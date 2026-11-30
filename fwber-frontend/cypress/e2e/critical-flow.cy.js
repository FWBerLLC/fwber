describe('Critical Flow: Match -> Chat', () => {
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

  const potentialMatch = {
    id: 2,
    name: 'Future Partner',
    bio: 'I like hiking',
    age: 25,
    locationDescription: 'New York, NY',
    avatarUrl: '/images/test-avatar.svg',
    compatibilityScore: 0.9,
    distance: 5,
    is_verified: true,
    photos: [{ id: 2, url: '/images/test-avatar.svg', is_private: false, is_primary: true }]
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
    // Fallback beneath the specifics (see friends-full.cy.js). Realtime
    // is Socket.io now (no EventSource mocks); with a fake token the
    // socket never connects and sends exercise the REST fallback.
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    // Keep E2E off so the plain-text REST fallback path is deterministic:
    // when key generation succeeds the composer switches to encrypted
    // mode and the payload is ciphertext (messaging-flow covers plain).
    cy.intercept('GET', '**/api/security/keys*', { statusCode: 503, body: {} }).as('keysOff');
    cy.intercept('POST', '**/api/security/keys', { statusCode: 503, body: {} }).as('keysPostOff');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/share-unlock/*', { statusCode: 200, body: { unlocked: false } }).as('getShareUnlock');
    cy.intercept('GET', '**/api/subscriptions/creator/*', { statusCode: 200, body: { is_subscribed: false } }).as('checkSubscription');
    // Matches page reads a bare array or { matches } (both normalized).
    cy.intercept('GET', '**/api/matches*', { statusCode: 200, body: { matches: [potentialMatch] } }).as('getMatches');
    cy.intercept('POST', '**/api/matches/action', {
      statusCode: 200,
      body: { action: 'like', is_match: true, message: "It's a match!" }
    }).as('mutualMatch');
    cy.intercept('GET', '**/api/matches/established', { statusCode: 200, body: { data: [conversation] } }).as('getConversations');
    cy.intercept('GET', '**/api/messages/2', { statusCode: 200, body: { messages: [] } }).as('getMessages');
    cy.intercept('GET', `**/api/matches/${potentialMatch.id}/insights`, {
      statusCode: 200,
      body: { data: { total_score: 85, is_locked: true, cost: 10, preview_message: 'Unlock for 10 tokens.' } }
    }).as('getInsights');
    cy.intercept('POST', '**/api/messages', {
      statusCode: 201,
      body: { message: { id: 56, sender_id: 1, receiver_id: 2, content: 'Hello World from E2E', message_type: 'text', created_at: new Date().toISOString() } }
    }).as('sendMessage');
  });

  it('completes the flow: View Match -> Like -> Connect -> Send Message', () => {
    // --- Step 1: Matching ---
    seedVisit('/matches');
    cy.url().should('include', '/matches');
    cy.wait('@getMatches');
    cy.contains('Future Partner', { timeout: 30000 }).should('be.visible');
    cy.contains('I like hiking').should('be.visible');

    cy.get('button.text-green-500').click({ force: true });
    cy.wait('@mutualMatch').its('request.body').should('deep.equal', {
      target_user_id: 2,
      action: 'like'
    });
    cy.contains('You matched with Future Partner!', { timeout: 10000 }).should('be.visible');

    // --- Step 2: Messaging ---
    seedVisit('/messages');
    cy.wait('@getConversations');
    cy.contains('Future Partner').should('be.visible').click();
    cy.wait('@getMessages');

    cy.get('input[placeholder*="Type a message"]').type('Hello World from E2E{enter}');
    cy.wait('@sendMessage').its('request.body').should('include', {
      receiver_id: 2,
      content: 'Hello World from E2E',
      message_type: 'text'
    });
    cy.get('input[placeholder*="Type a message"]').should('have.value', '');
    cy.contains('Hello World from E2E').should('be.visible');
  });
});
