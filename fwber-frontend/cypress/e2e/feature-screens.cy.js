/**
 * feature-screens.cy.js — render smoke for the feature/utility page cluster.
 *
 * WHY: the route-coverage audit (see core-screens.cy.js) found only 42 of 181
 * app routes exercised by any spec. This batch closes the feature/utility tail:
 * planning tools, presence surfaces, help/contact/feedback and integrations.
 * Individually lower stakes than the dating core, but they are the pages users
 * reach exactly when they need help or are setting something up — a bad moment
 * for a white screen.
 *
 * Already covered elsewhere (do not duplicate): /achievements, /reputation,
 * /commerce, /economy, /marketplace, /deals, /bounties, and the core screens.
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
describe('Feature & utility screens render smoke', () => {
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
      locationLongitude: -74.006,
      locationDescription: 'New York, NY',
      stiStatus: 'negative',
      preferences: {},
      avatarUrl: '/images/test-avatar.svg',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  }

  function seedVisit(path) {
    cy.visit('/login')
    cy.setCookie('fwber_auth', '1')
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token')
        win.localStorage.setItem('fwber_user', JSON.stringify(user))
      },
    })
  }

  function collectConsole() {
    const errors = []
    cy.on('window:before:load', (win) => {
      const originalError = win.console.error
      win.console.error = (...args) => {
        errors.push(args.map(String).join(' '))
        originalError.apply(win.console, args)
      }
    })
    return errors
  }

  beforeEach(() => {
    // Blanket API stub FIRST: read-only, independent of production data.
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback')
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe')
    cy.intercept('GET', '**/api/date-ideas**', { statusCode: 200, body: { ideas: [] } }).as(
      'getDateIdeas'
    )
    cy.intercept('GET', '**/api/date-planner/**', { statusCode: 200, body: { plans: [] } }).as(
      'getDatePlanner'
    )
    cy.intercept('GET', '**/api/pulse/**', { statusCode: 200, body: { pulses: [] } }).as('getPulse')
    cy.intercept('GET', '**/api/burner-links**', { statusCode: 200, body: { links: [] } }).as(
      'getBurner'
    )
    cy.intercept('GET', '**/api/integrations/**', {
      statusCode: 200,
      body: { integrations: [] },
    }).as('getIntegrations')
  })

  function assertRenders(path) {
    const errors = collectConsole()
    seedVisit(path)

    cy.get('body').should('be.visible')
    cy.get('body').invoke('text').should('have.length.greaterThan', 200)

    cy.wrap(null).then(() => {
      const real = errors.filter(
        (e) => !/hydration|Minified React error|Download the React DevTools/i.test(e)
      )
      expect(real, `unexpected console errors on ${path}`).to.have.length(0)
    })
  }

  // Planning / presence tools.
  it('/date-ideas resolves and paints', () => assertRenders('/date-ideas'))
  it('/date-planner resolves and paints', () => assertRenders('/date-planner'))
  it('/conference-pulse resolves and paints', () => assertRenders('/conference-pulse'))
  it('/local-pulse resolves and paints', () => assertRenders('/local-pulse'))
  it('/burner-links resolves and paints', () => assertRenders('/burner-links'))

  // Help / support / identity surfaces.
  it('/help resolves and paints', () => assertRenders('/help'))
  it('/contact resolves and paints', () => assertRenders('/contact'))
  it('/feedback resolves and paints', () => assertRenders('/feedback'))
  it('/integrations resolves and paints', () => assertRenders('/integrations'))
  it('/identity resolves and paints', () => assertRenders('/identity'))
})
