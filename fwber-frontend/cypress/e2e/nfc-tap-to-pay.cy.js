describe('NFC Tap-to-Pay Physical Redemption Flow', () => {
  const merchantUser = {
    id: 1,
    name: 'Test User',
    email: 'test@example.com',
    role: 'merchant',
    token_balance: 500,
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
      bio: 'Merchant',
      preferences: {},
      avatarUrl: '/images/test-avatar.svg',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  };

  // The old spec assumed a buyer-side "Pay with Tokens" modal driven by
  // the native bridge. That modal no longer exists: the shipped flow is
  // the merchant-side Quick POS in MerchantPOS, which writes an
  // fwber_payment_request payload through Web NFC (NDEFReader).
  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: merchantUser }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: merchantUser } }).as('getUser');
    cy.intercept('GET', '**/api/merchant-portal/profile', {
      statusCode: 200,
      body: { id: 1, business_name: "Joe's Pizza", category: 'Restaurant', verification_status: 'verified' }
    }).as('getMerchantProfile');
    cy.intercept('GET', '**/api/merchant-portal/promotions', { statusCode: 200, body: { data: [] } }).as('getPromotions');
    cy.intercept('GET', '**/api/merchant-portal/vibe-history', { statusCode: 200, body: [] }).as('getVibeHistory');
    cy.intercept('GET', '**/api/merchant-portal/inventory', {
      statusCode: 200,
      body: {
        items: [
          { id: 101, merchant_profile_id: 1, name: 'Detroit Dark Roast', description: 'Fresh artisanal coffee.', price_tokens: 15, stock_count: 50, is_available: true }
        ]
      }
    }).as('getInventory');
  });

  function seedVisit(path) {
    // Middleware cookie before navigation (see notifications.cy.js).
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(merchantUser));
        // Electron has no Web NFC; stub the reader so the broadcast
        // state machine runs (payload construction is the app logic).
        win.NDEFReader = class {
          async write() { return Promise.resolve(); }
        };
      }
    });
  }

  it('broadcasts a tap-to-pay request from the merchant Quick POS', () => {
    seedVisit('/merchant/dashboard');
    cy.wait('@getInventory');

    cy.contains('Quick POS (Tap-to-Pay)').should('be.visible');
    cy.contains('Detroit Dark Roast').should('be.visible');
    cy.contains('50 in stock').should('be.visible');

    cy.contains('button', 'Detroit Dark Roast').click();

    // Broadcasting overlay with the charge summary.
    cy.contains('Ready for Tap').should('be.visible');
    cy.contains('15 FWB').should('be.visible');

    // Cancel returns the POS to idle.
    cy.contains('button', 'Cancel Transaction').click();
    cy.contains('Ready for Tap').should('not.exist');
    cy.contains('Detroit Dark Roast').should('be.visible');
  });

  it('shows the empty state without inventory', () => {
    cy.intercept('GET', '**/api/merchant-portal/inventory', { statusCode: 200, body: { items: [] } }).as('getEmptyInventory');
    seedVisit('/merchant/dashboard');
    cy.wait('@getEmptyInventory');
    cy.contains('No inventory items found').should('be.visible');
  });
});
