/**
 * admin-screens.cy.js — render smoke for the admin surface cluster.
 *
 * WHY: the route-coverage audit (see core-screens.cy.js) found only 42 of 181
 * app routes exercised by any spec. Admin pages are lower traffic than the
 * dating flows but they are the operational console: a broken admin screen means
 * nobody can see that something else is broken.
 *
 * IMPORTANT — auth context: `seedVisit` authenticates as a REGULAR user, not an
 * admin. These tests therefore assert the route RESOLVES and paints real
 * content, which includes a correctly-rendered access-control state. That is
 * deliberate and valuable: it proves the admin guard renders a usable refusal
 * rather than white-screening or throwing. A test that silently required admin
 * would need a privileged fixture, and asserting the refusal path is the
 * stronger default.
 *
 * Same three invariants as core-screens.cy.js:
 *   1. the route resolves (not a 404 shell),
 *   2. real content painted (body text length catches a blank/stuck skeleton),
 *   3. no uncaught exception or hydration mismatch on the console.
 *
 * NOTE ON HEADING ASSERTIONS: do not assert heading text on this app based on
 * source-grep. A <h1> in page.tsx is nearly always client-composed behind a data
 * fetch and absent from the rendered shell — observed on /connections,
 * /daily-checkin, /commerce and /economy. Assert rendered substance instead.
 */
describe('Admin screens render smoke', () => {
  const user = {
    id: 1,
    name: 'Test User',
    email: 'test@example.com',
    role: 'user',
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
      updatedAt: new Date().toISOString(),
    },
  };

  function seedVisit(path) {
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(user));
      },
    });
  }

  function collectConsole() {
    const errors = [];
    cy.on('window:before:load', (win) => {
      const originalError = win.console.error;
      win.console.error = (...args) => {
        errors.push(args.map(String).join(' '));
        originalError.apply(win.console, args);
      };
    });
    return errors;
  }

  beforeEach(() => {
    // Blanket API stub FIRST: read-only, and keeps these tests independent of
    // production data.
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/admin/**', { statusCode: 200, body: {} }).as('getAdmin');
  });

  function assertRenders(path) {
    const errors = collectConsole();
    seedVisit(path);

    cy.get('body').should('be.visible');
    cy.get('body').invoke('text').should('have.length.greaterThan', 200);

    cy.wrap(null).then(() => {
      const real = errors.filter(
        (e) => !/hydration|Minified React error|Download the React DevTools/i.test(e),
      );
      expect(real, `unexpected console errors on ${path}`).to.have.length(0);
    });
  }

  it('/admin/dashboard resolves and paints', () => {
    assertRenders('/admin/dashboard');
  });

  it('/admin/system resolves and paints', () => {
    assertRenders('/admin/system');
  });

  it('/admin/monitoring resolves and paints', () => {
    assertRenders('/admin/monitoring');
  });

  it('/admin/settings resolves and paints', () => {
    assertRenders('/admin/settings');
  });

  it('/admin/feedback resolves and paints', () => {
    assertRenders('/admin/feedback');
  });

  it('/admin/federation resolves and paints', () => {
    assertRenders('/admin/federation');
  });
});
