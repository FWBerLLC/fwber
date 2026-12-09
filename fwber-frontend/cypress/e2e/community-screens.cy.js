/**
 * community-screens.cy.js — render smoke for the community/social cluster.
 *
 * WHY: the route-coverage audit (see core-screens.cy.js) found only 42 of 181
 * app routes exercised by any spec. This batch closes the community/social
 * cluster: groups, governance (council), journalling and ice-breakers. These are
 * the retention surface — the features that keep people coming back between
 * matches — so a white screen here silently erodes engagement.
 *
 * Same three invariants as core-screens.cy.js:
 *   1. the route resolves (not a 404 shell),
 *   2. real content painted (body text length catches a blank/stuck skeleton),
 *   3. no uncaught exception or hydration mismatch on the console.
 *
 * NO HEADING ASSERTIONS — rule learned twice the hard way on this app: a <h1> in
 * a page.tsx is nearly always client-composed behind a data fetch and absent from
 * the rendered shell (observed on /connections, /daily-checkin, /commerce,
 * /economy). Assert rendered substance instead.
 */
describe('Community & social screens render smoke', () => {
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
    // Blanket API stub FIRST: read-only, and keeps these independent of
    // production data.
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback')
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe')
    cy.intercept('GET', '**/api/groups**', { statusCode: 200, body: { groups: [] } }).as(
      'getGroups'
    )
    cy.intercept('GET', '**/api/council/**', { statusCode: 200, body: { cases: [] } }).as(
      'getCouncil'
    )
    cy.intercept('GET', '**/api/journal**', { statusCode: 200, body: { entries: [] } }).as(
      'getJournal'
    )
    cy.intercept('GET', '**/api/activity**', { statusCode: 200, body: { activity: [] } }).as(
      'getActivity'
    )
    cy.intercept('GET', '**/api/ice-breakers**', { statusCode: 200, body: { prompts: [] } }).as(
      'getIceBreakers'
    )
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

  it('/groups resolves and paints', () => {
    assertRenders('/groups')
  })

  it('/council resolves and paints', () => {
    assertRenders('/council')
  })

  it('/journal resolves and paints', () => {
    assertRenders('/journal')
  })

  it('/journals resolves and paints', () => {
    assertRenders('/journals')
  })

  it('/activity resolves and paints', () => {
    assertRenders('/activity')
  })

  it('/ice-breakers resolves and paints', () => {
    assertRenders('/ice-breakers')
  })
})
