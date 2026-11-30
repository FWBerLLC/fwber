describe('Optional Profile Attributes (Personality & Social)', () => {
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
    // Fallback beneath the specifics (see friends-full.cy.js). The editor
    // autosaves (debounced PUT /profile); there is no Save button flow.
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    // Current shape: GET /profile returns the UserProfile directly.
    cy.intercept('GET', '**/api/profile', {
      statusCode: 200,
      body: {
        id: 1,
        email: 'test@example.com',
        profile: {
          display_name: 'Test User',
          date_of_birth: '1990-01-01',
          gender: 'non-binary',
          location: { city: 'New York', state: 'NY', latitude: 40.7128, longitude: -74.0060 },
          looking_for: [],
          preferences: { age_range_min: 18, age_range_max: 50 }
        }
      }
    }).as('getProfile');
    cy.intercept('PUT', '**/api/profile', { statusCode: 200, body: { message: 'Profile updated' } }).as('updateProfile');
  });

  it('edits Personality & Social attributes and autosaves them', () => {
    seedVisit('/profile/edit');
    cy.wait('@getProfile');
    cy.contains('Basic Info').should('be.visible');

    // Optional attributes are id-keyed selects in the Basic Info tab.
    cy.get('#love_language').select('quality_time');
    cy.get('#personality_type').select('INTJ');
    cy.get('#religion').select('agnostic');
    cy.get('#political_views').select('liberal');

    // Autosave sends the whole form; the changed optionals ride along.
    cy.wait('@updateProfile', { timeout: 20000 }).then((interception) => {
      const body = interception.request.body;
      expect(body.love_language).to.equal('quality_time');
      expect(body.personality_type).to.equal('INTJ');
      expect(body.religion).to.equal('agnostic');
      expect(body.political_views).to.equal('liberal');
    });
  });
});
