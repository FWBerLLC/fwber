describe('Real-time Chat & Presence (Socket.io)', () => {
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
    // Fallback beneath the specifics (see friends-full.cy.js). Mercure
    // is gone: realtime is Socket.io, which cannot authenticate with a
    // fake token, so the page sits in its Disconnected state — the
    // degraded behavior under test here.
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
  });

  it('renders the status dashboard in the disconnected state', () => {
    seedVisit('/websocket');
    cy.contains('h1', 'WebSocket Real-Time Communication').should('be.visible');
    cy.contains('h3', 'Connection Status').should('be.visible');
    cy.contains('Disconnected').should('be.visible');
    cy.contains('h3', 'Online Users').should('be.visible');
    cy.contains('Something went wrong').should('not.exist');
  });

  it('keeps Connect/Disconnect controls honest while offline', () => {
    seedVisit('/websocket');
    cy.contains('button', 'Disconnect').should('be.disabled');
    cy.contains('button', 'Connect').should('be.visible');
  });

  it('accepts recipient and message input and enables send', () => {
    seedVisit('/websocket');
    cy.contains('button', 'Send Chat Message').should('be.disabled');
    cy.get('input[placeholder="Enter recipient user ID"]').type('2');
    cy.get('input[placeholder="Enter test message"]').type('Hello World');
    cy.contains('button', 'Send Chat Message').should('not.be.disabled');
    // Sending while disconnected must not crash the page.
    cy.contains('button', 'Send Chat Message').click();
    cy.contains('h1', 'WebSocket Real-Time Communication').should('be.visible');
    cy.contains('Something went wrong').should('not.exist');
  });

  it('renders the RealTimeChat recipient placeholder', () => {
    seedVisit('/websocket');
    cy.contains('Select a recipient to start chatting').should('be.visible');
  });
});
