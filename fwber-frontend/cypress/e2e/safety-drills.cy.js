describe('Safety Drills (Geo-Spoofing & Shadow Banning)', () => {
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

  const mockSpoof = { id: 201, user_id: 50, suspicion_score: 95, detected_at: new Date().toISOString(), is_confirmed_spoof: false };
  const mockThrottle = { id: 301, user_id: 60, severity: 3, reason: 'Repeated abuse', started_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString() };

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
      body: { stats: { flagged_artifacts: 0, active_throttles: 1, pending_spoof_detections: 1, moderation_actions_today: 5 }, recent_actions: [] }
    }).as('getDashboard');
    cy.intercept('GET', '**/api/moderation/flagged-content*', { statusCode: 200, body: { data: [] } }).as('getFlagged');
    cy.intercept('GET', '**/api/moderation/spoof-detections*', {
      statusCode: 200,
      body: { data: [mockSpoof], current_page: 1, last_page: 1, total: 1 }
    }).as('getSpoofs');
    cy.intercept('GET', '**/api/moderation/throttles*', {
      statusCode: 200,
      body: { data: [mockThrottle], current_page: 1, last_page: 1, total: 1 }
    }).as('getThrottles');
    cy.intercept('GET', '**/api/moderation/actions*', { statusCode: 200, body: { data: [] } }).as('getActions');
    // Current endpoint: /moderation/spoofs/:id/review (not spoof-detections).
    cy.intercept('POST', '**/api/moderation/spoofs/*/review', {
      statusCode: 200,
      body: { message: 'Spoof confirmed' }
    }).as('reviewSpoof');
    cy.intercept('DELETE', '**/api/moderation/throttles/*', {
      statusCode: 200,
      body: { message: 'Throttle removed' }
    }).as('removeThrottle');
  });

  it('allows confirming a geo-spoof detection', () => {
    seedVisit('/moderation');
    cy.contains('button', 'Geo-Spoofs').click();
    cy.wait('@getSpoofs');

    cy.contains('User #50').should('be.visible');
    cy.contains('Score: 95').should('be.visible');

    cy.contains('button', 'Confirm & Throttle').click();
    cy.wait('@reviewSpoof').then((interception) => {
      expect(interception.request.body).to.deep.include({ action: 'confirm', apply_throttle: true });
    });
  });

  it('allows removing an active shadow ban (throttle)', () => {
    seedVisit('/moderation');
    cy.contains('button', 'Throttles').click();
    cy.wait('@getThrottles');

    cy.contains('User #60').should('be.visible');
    cy.contains('Severity 3').should('be.visible');
    cy.contains('Reason: Repeated abuse').should('be.visible');

    cy.contains('button', 'Remove').click();
    cy.wait('@removeThrottle').then((interception) => {
      expect(interception.request.url).to.include('/api/moderation/throttles/301');
    });
  });
});
