describe('User Onboarding Flow', () => {
  const user = {
    id: 1,
    name: 'New User',
    email: 'new@example.com',
    emailVerifiedAt: new Date().toISOString(),
    onboarding_completed_at: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    profile: {
      displayName: 'New User',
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
    // Fallback beneath the specifics (see friends-full.cy.js). It also
    // absorbs the wizard's debounced auto-save PUTs.
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    // Current shape: GET /profile returns the UserProfile directly.
    cy.intercept('GET', '**/api/profile', {
      statusCode: 200,
      body: {
        id: 1,
        email: 'new@example.com',
        profile: {
          display_name: '',
          date_of_birth: '',
          gender: '',
          location: { city: '', state: '', latitude: 0, longitude: 0 },
          looking_for: [],
          preferences: { age_range_min: 18, age_range_max: 50 }
        }
      }
    }).as('getProfile');
    cy.intercept('PUT', '**/api/profile', { statusCode: 200, body: { message: 'Profile updated' } }).as('updateProfile');
    cy.intercept('GET', '**/api/photos', { statusCode: 200, body: { success: true, data: [] } }).as('getPhotos');
    cy.intercept('POST', '**/api/onboarding/complete', { statusCode: 200, body: { message: 'Onboarding completed' } }).as('completeOnboarding');
  });

  it('completes the full onboarding wizard', () => {
    seedVisit('/onboarding');
    cy.wait('@getProfile');

    // Step 1: Welcome
    cy.contains('Welcome to').should('be.visible');
    cy.contains('button', 'Next').click();

    // Step 2: Basic Info — fill, then Next persists via PUT /profile
    // (the client maps date_of_birth onto the birthdate column too).
    cy.contains('Basic Info').should('be.visible');
    cy.get('#display_name').type('Test User');
    cy.get('select').eq(0).select('01');
    cy.get('select').eq(1).select('01');
    cy.get('select').eq(2).select('1990');
    cy.get('#gender').select('Male');
    cy.get('#city').type('New York');
    cy.get('#state').type('NY');
    cy.contains('button', 'Next').click();
    cy.wait('@updateProfile').its('request.body').should('include', {
      display_name: 'Test User',
      birthdate: '1990-01-01'
    });

    // Step 3: Photos (upload is optional; onboarding-skip covers the
    // pure-skip walk, here we just move through with data entered).
    cy.contains('Add your best photos').should('be.visible');
    cy.contains('button', 'Next').click();

    // Steps 4-8: advance through the optional sections.
    for (const title of ['Physical', 'Lifestyle', 'Personality', 'Intimate', 'Preferences']) {
      cy.contains(title).should('be.visible');
      cy.contains('button', 'Next').click();
    }

    // Step 9: Complete -> Finish calls /onboarding/complete and lands
    // on the dashboard.
    cy.contains("You're All Set!").should('be.visible');
    cy.contains('button', 'Finish').click();
    cy.wait('@completeOnboarding');
    cy.url().should('include', '/dashboard');
  });

  it('persists only what was entered on the basics step', () => {
    seedVisit('/onboarding');
    cy.wait('@getProfile');
    cy.contains('button', 'Next').click();

    cy.contains('Basic Info').should('be.visible');
    cy.get('#display_name').type('Minimal User');
    cy.get('select').eq(0).select('05');
    cy.get('select').eq(1).select('05');
    cy.get('select').eq(2).select('1995');
    cy.get('#gender').select('Female');
    cy.contains('button', 'Next').click();

    cy.wait('@updateProfile').then((interception) => {
      const body = interception.request.body;
      expect(body.display_name).to.equal('Minimal User');
      expect(body.birthdate).to.equal('1995-05-05');
    });
    cy.contains('Add your best photos').should('be.visible');
  });
});
