describe('Token-Gated Events', () => {
  const user = {
    id: 1,
    name: 'Rich User',
    email: 'rich@example.com',
    token_balance: 1000,
    emailVerifiedAt: new Date().toISOString(),
    onboarding_completed_at: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    profile: {
      displayName: 'Rich User',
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
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/events/101', {
      statusCode: 200,
      body: {
        id: 101,
        title: 'Exclusive Party',
        description: 'VIP only',
        starts_at: new Date(Date.now() + 86400000).toISOString(),
        ends_at: new Date(Date.now() + 90000000).toISOString(),
        location_name: 'Secret Location',
        price: 0,
        token_cost: 100,
        status: 'upcoming',
        attendees_count: 10,
        attendees: []
      }
    }).as('getEvent');
    cy.intercept('GET', '**/api/wallet', {
      statusCode: 200,
      body: { balance: '1000.00', transactions: [], referral_code: 'REF123', wallet_address: 'SOL_ADDR', referral_count: 0, golden_tickets_remaining: 0 }
    }).as('getWallet');
    cy.intercept('POST', '**/api/events/101/rsvp', {
      statusCode: 200,
      body: { status: 'attending', paid: true }
    }).as('rsvpEvent');
  });

  it('requires payment for a token-gated event', () => {
    seedVisit('/events/101');
    cy.wait('@getEvent');
    cy.contains('Exclusive Party').should('be.visible');

    cy.contains('button', 'Attend').click();

    cy.contains('Purchase Ticket').should('be.visible');
    cy.contains('100 Tokens').should('be.visible');

    cy.contains('button', 'Pay 100 Tokens').click();

    cy.wait('@rsvpEvent').its('request.body').should('deep.include', {
      status: 'attending',
      payment_method: 'token'
    });
    cy.contains('Purchase Ticket').should('not.exist');
  });
});
