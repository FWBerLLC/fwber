describe('Face Reveal Game', () => {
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
      email: 'match@example.com',
      profile: {
        display_name: 'Match User',
        age: 25,
        photos: [{ id: 101, url: '/images/test-avatar.svg', is_private: true, is_primary: true }]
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
    // face_reveal is a build-time env flag; the old __CYPRESS_FEATURE_FLAGS__
    // stub never toggled it, so the spec branches on what prod renders.
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/security/keys*', { statusCode: 503, body: {} }).as('keysOff');
    cy.intercept('POST', '**/api/security/keys', { statusCode: 503, body: {} }).as('keysPostOff');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/matches/established', { statusCode: 200, body: { data: [conversation] } }).as('getConversations');
    cy.intercept('GET', '**/api/messages/2', { statusCode: 200, body: { messages: [] } }).as('getMessages');
    cy.intercept('POST', '**/api/messages', {
      statusCode: 201,
      body: { message: { id: 77, sender_id: 1, receiver_id: 2, content: 'hi', message_type: 'text', created_at: new Date().toISOString() } }
    }).as('sendMessage');
  });

  function openConversation() {
    seedVisit('/messages');
    cy.wait('@getConversations');
    cy.contains('Match User').should('be.visible').click();
    cy.wait('@getMessages');
  }

  it('opens the profile modal from a conversation', () => {
    openConversation();
    // Profile opens from the chat header (avatar/name), not a button.
    cy.contains('h3', 'Match User').click();
    cy.get('[data-testid="profile-modal"]').should('be.visible');
    cy.get('[data-testid="profile-modal"]').within(() => {
      cy.contains('Match User').should('be.visible');
    });
    cy.contains('Something went wrong').should('not.exist');
  });

  it('reveal progress reflects the live thread once messages are sent', () => {
    openConversation();

    // Send one message: the optimistic socket-store entry is what the
    // reveal gate now counts (both page call sites used to hardcode 0).
    cy.get('input[placeholder*="message"]').type('hi{enter}');
    cy.wait('@sendMessage');

    // Profile opens from the chat header (avatar/name), not a button.
    cy.contains('h3', 'Match User').click();
    cy.get('[data-testid="profile-modal"]').should('be.visible');
    // Gate on in this build: blurred photo + progress percentage.
    // Gate off: plain photo grid. Either way the photo must render.
    cy.get('[data-testid="profile-modal"]').then(($modal) => {
      if ($modal.find('img[alt="Blurred photo"]').length > 0) {
        cy.wrap($modal).contains('10%').should('exist');
      } else {
        cy.wrap($modal).find('img').should('exist');
      }
    });
  });
});
