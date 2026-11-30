describe('Moderation Dashboard', () => {
  const moderator = {
    id: 99,
    name: 'Mod User',
    email: 'mod@example.com',
    is_moderator: true,
    emailVerifiedAt: new Date().toISOString(),
    onboarding_completed_at: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    profile: {
      displayName: 'Mod User',
      dateOfBirth: '1990-01-01',
      gender: 'non-binary',
      pronouns: 'they/them',
      sexualOrientation: 'pansexual',
      relationshipStyle: 'polyamorous',
      bio: 'Moderator',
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
        win.localStorage.setItem('fwber_token', 'mod-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(moderator));
      }
    });
  }

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: moderator }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: moderator } }).as('getUser');
    cy.intercept('GET', '**/api/moderation/dashboard', {
      statusCode: 200,
      body: {
        stats: { flagged_artifacts: 5, active_throttles: 2, pending_spoof_detections: 1, moderation_actions_today: 10 },
        recent_actions: []
      }
    }).as('getDashboard');
    cy.intercept('GET', '**/api/moderation/flagged-content*', {
      statusCode: 200,
      body: {
        data: [
          { id: 101, user_id: 5, type: 'text', content: 'Inappropriate content', flag_count: 3, created_at: new Date().toISOString() }
        ]
      }
    }).as('getFlagged');
    cy.intercept('POST', '**/api/moderation/flags/*/review', {
      statusCode: 200,
      body: { message: 'Action completed successfully' }
    }).as('reviewFlag');
    // Other tabs load eagerly too.
    cy.intercept('GET', '**/api/moderation/spoof-detections*', { statusCode: 200, body: { data: [] } }).as('getSpoofs');
    cy.intercept('GET', '**/api/moderation/throttles*', { statusCode: 200, body: { data: [] } }).as('getThrottles');
    cy.intercept('GET', '**/api/moderation/actions*', { statusCode: 200, body: { data: [] } }).as('getActions');
  });

  it('loads dashboard and allows reviewing flags', () => {
    seedVisit('/moderation');
    cy.wait('@getDashboard');

    cy.contains('Moderation Dashboard', { timeout: 10000 }).should('be.visible');
    cy.contains('Flagged Posts').parent().contains('5');

    cy.wait('@getFlagged');
    cy.contains('Inappropriate content').should('be.visible');

    cy.contains('button', 'Approve').click();
    cy.wait('@reviewFlag').its('request.body').should('include', {
      action: 'approve',
      reason: 'Content approved'
    });
  });
});
