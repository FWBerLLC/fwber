describe('Media Messaging Flow', () => {
  const user = {
    id: 1,
    name: 'Test User',
    email: 'test@example.com',
    emailVerifiedAt: new Date().toISOString(),
    onboarding_completed_at: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    profile: {
      displayName: 'Test User',
      dateOfBirth: '1990-01-01',
      gender: 'non-binary',
      pronouns: 'they/them',
      sexualOrientation: 'pansexual',
      relationshipStyle: 'polyamorous',
      bio: 'Test bio',
      preferences: {},
      avatarUrl: '/images/test-avatar.svg',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  };

  const conversation = {
    id: 101,
    user1_id: 1,
    user2_id: 2,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    last_message: null,
    other_user: {
      id: 2,
      email: 'partner@example.com',
      profile: {
        display_name: 'Future Partner',
        age: 25,
        photos: [{ id: 2, url: '/images/test-avatar.svg', is_private: false, is_primary: true }]
      }
    }
  };

  function seedVisit(path) {
    // Middleware cookie before navigation (see notifications.cy.js).
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(user));
      }
    });
  }

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/security/keys*', { statusCode: 503, body: {} }).as('keysOff');
    cy.intercept('POST', '**/api/security/keys', { statusCode: 503, body: {} }).as('keysPostOff');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/matches/established', { statusCode: 200, body: { data: [conversation] } }).as('getConversations');
    cy.intercept('GET', '**/api/messages/2', { statusCode: 200, body: { messages: [] } }).as('getMessages');
  });

  it('sends a media message as multipart FormData', () => {
    let seenContentType = '';
    cy.intercept('POST', '**/api/messages', (req) => {
      seenContentType = req.headers['content-type'] || '';
      req.reply({
        statusCode: 201,
        body: {
          message: {
            id: 2, conversation_id: 101, sender_id: 1, receiver_id: 2, content: '',
            message_type: 'image', media_url: '/images/test-image.jpg', created_at: new Date().toISOString()
          }
        }
      });
    }).as('sendMessage');

    seedVisit('/messages');
    cy.wait('@getConversations');
    cy.contains('Future Partner').should('be.visible').click();
    cy.wait('@getMessages');

    // Attach a file (hidden input) — a filename chip appears pre-send.
    cy.get('input[type="file"]').selectFile({
      contents: Cypress.Buffer.from('fake image content'),
      fileName: 'test-image.jpg',
      mimeType: 'image/jpeg'
    }, { force: true });
    cy.contains('test-image.jpg').should('be.visible');

    cy.contains('button', 'Send').click();
    cy.wait('@sendMessage');

    // Current contract: multipart POST (media + receiver_id + type),
    // and the composer clears its selected file afterwards. The bubble
    // itself arrives via socket echo, which the harness cannot fake —
    // so the POST contract and composer state are the durable signals.
    cy.wrap(null).then(() => {
      expect(seenContentType).to.include('multipart/form-data');
    });
    cy.contains('test-image.jpg').should('not.exist');
  });
});
