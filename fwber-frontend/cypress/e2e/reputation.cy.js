describe('Reputation & Trust Hub', () => {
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
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/trust-score', {
      statusCode: 200,
      body: {
        user_id: 1,
        score: 72,
        level: 'silver',
        max_score: 100,
        factors: { email_verified: true, profile_verified: true, id_verified: false, photo_count: 3, message_count: 12 },
        next_level: 'gold',
        next_level_requirements: 'Get ID verified (+15) to reach gold'
      }
    }).as('getTrustScore');
  });

  it('shows the trust score with level, factors, and next-level guidance', () => {
    seedVisit('/reputation');
    cy.wait('@getTrustScore');

    cy.contains('h1', 'Reputation & Trust').should('be.visible');
    cy.contains('Trust Score').should('be.visible');
    cy.contains('72').should('be.visible');
    cy.contains('silver').should('be.visible');
    cy.contains('Email verified').should('be.visible');
    cy.contains('ID verified').should('be.visible');
    cy.contains('To reach').should('be.visible');
    cy.contains('Get ID verified (+15) to reach gold').should('be.visible');
  });

  it('links to the reputation surfaces', () => {
    seedVisit('/reputation');
    cy.contains('a', 'Achievements').should('have.attr', 'href', '/achievements');
    cy.contains('a', 'Leaderboard').should('have.attr', 'href', '/leaderboard');
  });
});
