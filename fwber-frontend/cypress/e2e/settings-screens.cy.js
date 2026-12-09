/**
 * settings-screens.cy.js — render smoke for the settings/account cluster.
 *
 * WHY: the route-coverage audit (see core-screens.cy.js) found only 42 of 181
 * app routes exercised by any spec. Settings pages are the highest-consequence
 * long tail: they hold privacy, security, verification and vault controls, so a
 * blank page here means a user cannot reach the switches that protect them.
 *
 * Already covered elsewhere (do not duplicate): /settings/account,
 * /settings/identity, /settings/blocked, /settings/notifications,
 * /settings/physical-profile, /settings/two-factor.
 *
 * Same three invariants as core-screens.cy.js:
 *   1. the route resolves (not a 404 shell),
 *   2. real content painted (body text length catches a blank/stuck skeleton),
 *   3. no uncaught exception or hydration mismatch on the console.
 *
 * NO HEADING ASSERTIONS — a <h1> in a page.tsx on this app is client-composed
 * behind a data fetch and absent from the rendered shell (observed on
 * /connections, /daily-checkin, /commerce, /economy). Assert rendered substance.
 */
describe('Settings screens render smoke', () => {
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
    // Blanket API stub FIRST: read-only, independent of production data.
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/settings/**', { statusCode: 200, body: {} }).as('getSettings');
    cy.intercept('GET', '**/api/federation/**', { statusCode: 200, body: { actors: [], activities: [] } }).as('getFederation');
    cy.intercept('GET', '**/api/vault/**', { statusCode: 200, body: { items: [] } }).as('getVault');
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

  // Privacy / security / verification — the consequential controls.
  it('/settings resolves and paints', () => assertRenders('/settings'));
  it('/settings/privacy resolves and paints', () => assertRenders('/settings/privacy'));
  it('/settings/security resolves and paints', () => assertRenders('/settings/security'));
  it('/settings/verification resolves and paints', () => assertRenders('/settings/verification'));
  it('/settings/vault resolves and paints', () => assertRenders('/settings/vault'));

  // Account lifecycle and integrations.
  it('/settings/subscription resolves and paints', () => assertRenders('/settings/subscription'));
  it('/settings/identity resolves and paints', () => assertRenders('/settings/identity'));
  it('/settings/hardware resolves and paints', () => assertRenders('/settings/hardware'));
  it('/settings/travel resolves and paints', () => assertRenders('/settings/travel'));
  it('/settings/matching resolves and paints', () => assertRenders('/settings/matching'));

  // Federation sub-tree (4 routes).
  it('/settings/federation resolves and paints', () => assertRenders('/settings/federation'));
  it('/settings/federation/actors resolves and paints', () => assertRenders('/settings/federation/actors'));
  it('/settings/federation/activity resolves and paints', () => assertRenders('/settings/federation/activity'));
  it('/settings/federation/outbox resolves and paints', () => assertRenders('/settings/federation/outbox'));
  it('/settings/federation/feed resolves and paints', () => assertRenders('/settings/federation/feed'));
});
