describe('Nearby Users', () => {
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

  const nearbyBody = {
    success: true,
    data: [
      {
        id: 2,
        display_name: 'Nearby Friend',
        age: 25,
        gender: 'female',
        is_recent: true,
        location: { latitude: 40.7130, longitude: -74.0060, distance: '20m', last_updated: new Date().toISOString() }
      },
      {
        id: 3,
        display_name: 'Far Friend',
        age: 30,
        gender: 'male',
        is_recent: false,
        location: { latitude: 40.7200, longitude: -74.0060, distance: '800m', last_updated: new Date(Date.now() - 3600000).toISOString() }
      }
    ],
    meta: { total: 2, radius: 1000, center: { latitude: 40.7128, longitude: -74.0060 } }
  };

  function seedVisit(path) {
    // Middleware cookie before navigation (see notifications.cy.js).
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(user));
        // The page fetches only after browser geolocation resolves.
        cy.stub(win.navigator.geolocation, 'getCurrentPosition').callsFake((cb) =>
          cb({ coords: { latitude: 40.7128, longitude: -74.0060, accuracy: 10 } })
        );
      }
    });
  }

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js). The old
    // Mercure/EventSource mocks are gone; realtime is Socket.io now.
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/location/nearby*', { statusCode: 200, body: nearbyBody }).as('getNearbyUsers');
  });

  it('loads the login page', () => {
    cy.visit('/login');
    cy.contains('Sign in to').should('be.visible');
  });

  it('redirects to login if unauthenticated', () => {
    cy.clearLocalStorage();
    cy.visit('/nearby');
    cy.url().should('include', '/login');
  });

  it('loads nearby users when authenticated', () => {
    seedVisit('/nearby');
    cy.contains('People Nearby').should('be.visible');
    cy.wait('@getNearbyUsers');

    cy.contains('Nearby Friend').should('be.visible');
    cy.contains('20m').should('be.visible');
    cy.contains('Active').should('be.visible');

    cy.contains('Far Friend').should('be.visible');
    cy.contains('800m').should('be.visible');
    cy.contains('Inactive').should('be.visible');

    cy.get('input[type="range"]').should('exist');
  });
});
