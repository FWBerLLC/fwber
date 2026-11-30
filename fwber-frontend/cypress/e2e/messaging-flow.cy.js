describe('Messaging Flow', () => {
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
      locationLatitude: 40.7128,
      locationLongitude: -74.0060,
      locationDescription: 'New York, NY',
      stiStatus: 'negative',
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
    // Fallback beneath the specifics (see friends-full.cy.js). The old
    // Mercure/EventSource mocks are gone: realtime is Socket.io now, and
    // with a fake token the socket never connects, so sending exercises
    // the REST fallback in RealTimeChat (POST /messages).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/matches/established', { statusCode: 200, body: { data: [conversation] } }).as('getConversations');
    cy.intercept('GET', '**/api/messages/2', {
      statusCode: 200,
      body: {
        messages: [
          { id: 55, sender_id: 2, receiver_id: 1, content: 'Hi there!', message_type: 'text', created_at: new Date().toISOString() }
        ]
      }
    }).as('getMessages');
    cy.intercept('POST', '**/api/messages', {
      statusCode: 201,
      body: { message: { id: 56, sender_id: 1, receiver_id: 2, content: 'Hello!', message_type: 'text', created_at: new Date().toISOString() } }
    }).as('sendMessage');
  });

  it('opens a conversation and sends a message via the REST fallback', () => {
    seedVisit('/messages');
    cy.wait('@getConversations');
    cy.contains('Future Partner').should('be.visible');

    cy.contains('Future Partner').click();
    cy.wait('@getMessages');

    cy.get('input[placeholder*="Type a message"]').type('Hello!{enter}');

    // Socket is unconnected in the harness, so RealTimeChat falls back
    // to POST /messages with the current contract.
    cy.wait('@sendMessage').its('request.body').should('include', {
      receiver_id: 2,
      content: 'Hello!',
      message_type: 'text'
    });
    // Optimistic render shows the sent message immediately.
    cy.contains('Hello!').should('be.visible');
  });
});
