describe('ZK-Identity and AR Navigation Flows', () => {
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

  const conversation = {
    id: 101,
    user1_id: 1,
    user2_id: 2,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    last_message: null,
    other_user: {
      id: 2,
      email: 'ar@example.com',
      profile: {
        display_name: 'AR Target User',
        age: 25,
        photos: [{ id: 2, url: '/images/test-avatar.svg', is_private: false, is_primary: true }]
      }
    }
  };

  function seedVisit(path, geoStub) {
    // Middleware cookie before navigation (see notifications.cy.js).
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(user));
        if (geoStub) geoStub(win);
      }
    });
  }

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/security/keys*', { statusCode: 503, body: {} }).as('keysOff');
    cy.intercept('POST', '**/api/security/keys', { statusCode: 503, body: {} }).as('keysPostOff');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
  });

  it('displays the ZK verification state on the identity page', () => {
    // The old spec asserted a [data-testid="zk-verified-badge"] on
    // /profile; the surface now lives at /settings/identity and reads
    // GET /identity/status.
    cy.intercept('GET', '**/api/identity/status', {
      statusCode: 200,
      body: { data: { is_id_verified: true, issuer: 'civic-pass', verified_at: new Date().toISOString() } }
    }).as('getIdentityStatus');

    seedVisit('/settings/identity');
    cy.wait('@getIdentityStatus');
    cy.contains('Verified Identity').should('be.visible');
    cy.contains('ZERO KNOWLEDGE SECURED').should('be.visible');
    cy.contains('civic-pass').should('be.visible');
  });

  it('shows the verify call-to-action when unverified', () => {
    cy.intercept('GET', '**/api/identity/status', {
      statusCode: 200,
      body: { data: { is_id_verified: false } }
    }).as('getIdentityStatus');

    seedVisit('/settings/identity');
    cy.wait('@getIdentityStatus');
    cy.contains('Verification Required').should('be.visible');
    cy.contains('button', 'Verify My Identity').should('be.visible');
  });

  it('opens AR Navigation view from a match', () => {
    cy.intercept('GET', '**/api/matches/established', { statusCode: 200, body: { data: [conversation] } }).as('getConversations');
    cy.intercept('GET', '**/api/messages/2', { statusCode: 200, body: { messages: [] } }).as('getMessages');
    cy.intercept('GET', '**/api/location/aura/*', {
      statusCode: 200,
      body: { data: { id: 2, name: 'AR Target User', latitude: 40.7128, longitude: -74.0060, last_updated: new Date().toISOString() } }
    }).as('getAura');

    seedVisit('/messages', (win) => {
      cy.stub(win.navigator.geolocation, 'watchPosition').callsFake((success) => {
        success({ coords: { latitude: 40.7125, longitude: -74.0065, accuracy: 10 } });
        return 1;
      });
      // A denied camera swaps the whole AR view for a HARDWARE FAULT
      // screen, and a plain-object stream fails srcObject assignment —
      // resolve a real (canvas-captured) MediaStream instead.
      const canvas = win.document.createElement('canvas');
      cy.stub(win.navigator.mediaDevices, 'getUserMedia').resolves(canvas.captureStream());
    });

    cy.wait('@getConversations');
    cy.contains('AR Target User').should('be.visible').click();
    cy.wait('@getMessages');

    cy.get('button[title="Locate Match (AR)"]').click();
    cy.wait('@getAura');

    // Current overlay: "Locating {name}" header + distance badge
    // (no AR Navigation title / close-ar-view testid anymore).
    cy.contains('Locating AR Target User').should('be.visible');
    cy.contains('meters away').should('be.visible');

    cy.get('button:has(svg.lucide-x)').last().click();
    cy.contains('Locating AR Target User').should('not.exist');
  });
});
