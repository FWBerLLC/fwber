describe('Onboarding Flow', () => {
  const user = {
    id: 1,
    name: 'Test User',
    email: 'test@example.com',
    emailVerifiedAt: new Date().toISOString(),
    onboarding_completed_at: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    profile: {
      displayName: 'Test User',
      dateOfBirth: '1990-01-01',
      gender: 'non-binary',
      pronouns: 'they/them',
      sexualOrientation: 'pansexual',
      relationshipStyle: 'polyamorous',
      bio: '',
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
    // Current shape: GET /profile returns the UserProfile directly.
    cy.intercept('GET', '**/api/profile', {
      statusCode: 200,
      body: {
        id: 1,
        email: 'test@example.com',
        profile: {
          display_name: '',
          gender: '',
          looking_for: [],
          location: { city: '', state: '', latitude: 0, longitude: 0 },
          preferences: { age_range_min: 18, age_range_max: 50 }
        }
      }
    }).as('getProfile');
    cy.intercept('PUT', '**/api/profile', { statusCode: 200, body: { message: 'Profile updated' } }).as('updateProfile');
  });

  it('completes the basic info step with location sanitization', () => {
    seedVisit('/onboarding');
    cy.wait('@getProfile');

    // Welcome step (current heading is "Welcome to FWBer!")
    cy.contains('Welcome to').should('be.visible');
    cy.contains('button', 'Next').click();

    // Basic Info step — DOB is three selects now (no #dob input).
    cy.contains('Basic Info').should('be.visible');
    cy.get('#display_name').type('Test User');
    cy.get('select').eq(0).select('01');
    cy.get('select').eq(1).select('01');
    cy.get('select').eq(2).select('1990');
    cy.get('#gender').select('non-binary');

    // Leave location empty to test sanitization.
    cy.contains('button', 'Next').click();

    cy.wait('@updateProfile').then((interception) => {
      const body = interception.request.body;
      expect(body.display_name).to.equal('Test User');
      expect(body.birthdate).to.equal('1990-01-01');
      expect(body.gender).to.equal('non-binary');
      // Empty location fields are stripped before the update is sent
      // (the field is either omitted entirely or an empty object).
      expect(body.location ?? {}).to.deep.equal({});
    });

    cy.contains('Add your best photos').should('be.visible');
  });
});
