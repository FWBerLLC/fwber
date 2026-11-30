describe('Face Blur Feature', () => {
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
    // NOTE: clientFaceBlur is a build-time env flag
    // (NEXT_PUBLIC_FEATURE_CLIENT_FACE_BLUR), so no runtime intercept
    // can toggle it — the old spec's /config/features stub was inert.
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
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
    cy.intercept('GET', '**/api/photos', { statusCode: 200, body: { success: true, data: [] } }).as('getPhotos');
  });

  it('loads the photo upload component without crashing', () => {
    seedVisit('/onboarding');
    cy.wait('@getProfile');
    cy.contains('button', 'Next').click(); // Welcome -> Basic Info
    cy.contains('button', 'Next').click(); // Basic Info -> Photos

    cy.contains('Add your best photos').should('be.visible');
    cy.get('input[type="file"]').should('exist');
    cy.contains('Something went wrong').should('not.exist');
  });

  it('handles file selection without a module error', () => {
    seedVisit('/onboarding');
    cy.wait('@getProfile');
    cy.contains('button', 'Next').click();
    cy.contains('button', 'Next').click();
    cy.contains('Add your best photos').should('be.visible');

    cy.get('input[type="file"]').selectFile({
      contents: Cypress.Buffer.from('fake image content'),
      fileName: 'test-image.jpg',
      mimeType: 'image/jpeg'
    }, { force: true });

    // Whether the build-time blur flag is on (processing state) or off
    // (straight to preview), the component must not crash.
    cy.contains('Something went wrong').should('not.exist');
    cy.contains('Module factory').should('not.exist');
    cy.contains('Add your best photos').should('be.visible');
  });
});
