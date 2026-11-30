describe('Admin Analytics Dashboard', () => {
  const adminUser = {
    id: 1,
    name: 'Admin User',
    email: 'admin@example.com',
    role: 'admin',
    is_admin: true,
    emailVerifiedAt: new Date().toISOString(),
    onboarding_completed_at: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    profile: {
      displayName: 'Admin User',
      dateOfBirth: '1990-01-01',
      gender: 'non-binary',
      pronouns: 'they/them',
      sexualOrientation: 'pansexual',
      relationshipStyle: 'polyamorous',
      bio: 'Admin',
      preferences: {},
      avatarUrl: '/images/test-avatar.svg',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  };

  const platformBody = {
    users: { total: 1250, active: 450, new_today: 12, growth_rate: 5.4 },
    messages: {
      total: 85000,
      average_per_user: 68,
      moderation_stats: { flagged: 15, approved: 10, rejected: 2, pending_review: 3 }
    },
    locations: { active_areas: 3, coverage_radius: 50, most_active: [{ name: 'Downtown', active_users: 120, message_count: 4500 }] },
    trends: {
      hourly_activity: [{ hour: 10, messages: 150 }, { hour: 11, messages: 300 }],
      top_categories: [{ category: 'General', count: 500 }, { category: 'Tech', count: 300 }]
    },
    performance: { api_response_time: 45, sse_connections: 120, cache_hit_rate: 92.5, error_rate: 0.1 }
  };

  function seedVisit(path) {
    // Middleware cookie before navigation (see notifications.cy.js).
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'admin-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(adminUser));
      }
    });
  }

  function mockAnalytics() {
    // Generic first: Cypress matches intercepts in reverse registration
    // order, so the specifics below must be registered after it.
    cy.intercept('GET', '**/api/analytics*', { statusCode: 200, body: platformBody }).as('getPlatformAnalytics');
    cy.intercept('GET', '**/api/analytics/boosts*', {
      statusCode: 200,
      body: { active_total: 0, active_standard: 0, active_super: 0, revenue_total: 0, revenue_today: 0, recent_purchases: [] }
    }).as('getBoosts');
    cy.intercept('GET', '**/api/analytics/failed-jobs*', { statusCode: 200, body: { jobs: [], data: [] } }).as('getFailedJobs');
    cy.intercept('GET', '**/api/analytics/retention*', { statusCode: 200, body: [] }).as('getRetention');
    cy.intercept('GET', '**/api/rate-limits/stats/*', { statusCode: 200, body: {} }).as('getRateLimits');
    cy.intercept('GET', '**/api/analytics/slow-requests/stats*', { statusCode: 200, body: [] }).as('getSlowStats');
    cy.intercept('GET', '**/api/analytics/slow-requests/analysis*', { statusCode: 200, body: [] }).as('getSlowAnalysis');
    cy.intercept('GET', '**/api/analytics/realtime*', {
      statusCode: 200,
      body: { active_connections: 85, messages_per_minute: 42, system_load: 25 }
    }).as('getRealtimeMetrics');
    cy.intercept('GET', '**/api/analytics/moderation*', {
      statusCode: 200,
      body: {
        ai_accuracy: 98.5,
        human_review_rate: 1.5,
        false_positive_rate: 0.2,
        average_review_time: 45,
        top_flagged_categories: [{ category: 'Spam', count: 10 }, { category: 'Harassment', count: 5 }]
      }
    }).as('getModerationInsights');
    cy.intercept('GET', '**/api/analytics/slow-requests*', {
      statusCode: 200,
      body: [{ id: 1, method: 'GET', url: 'http://localhost/api/slow-endpoint', duration_ms: 1500, status_code: 200, occurred_at: new Date().toISOString() }]
    }).as('getSlowRequests');
    cy.intercept('GET', '**/api/config/health*', {
      statusCode: 200,
      body: { status: 'healthy', services: { database: 'up', cache: 'up', mercure: 'up' } }
    }).as('getSystemHealth');
  }

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: adminUser }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: adminUser } }).as('getUser');
  });

  it('loads the analytics dashboard and displays key metrics', () => {
    mockAnalytics();
    seedVisit('/analytics');
    cy.wait('@getPlatformAnalytics');

    cy.contains('h1', 'Platform Analytics').should('be.visible');
    cy.contains('Admin Observatory').should('be.visible');

    cy.contains('Total Users').should('exist');
    cy.contains('1,250').should('exist');
    cy.contains('Active Users').should('exist');
    cy.contains('450').should('exist');
    cy.contains('85,000').should('exist');

    cy.contains('h2', 'System Health').should('be.visible');
    cy.contains('Healthy').should('exist');

    cy.contains('Active Connections').should('exist');
    cy.contains('85').should('exist');

    cy.contains('AI Accuracy').should('exist');
    cy.contains('98.5%').should('exist');

    cy.contains('http://localhost/api/slow-endpoint').should('exist');
  });

  it('handles error states gracefully', () => {
    // All sub-endpoints healthy; only the platform query fails (React
    // Query retries, then the page swaps the skeleton for the error card).
    mockAnalytics();
    cy.intercept('GET', '**/api/analytics*', { statusCode: 500, body: { message: 'Internal Server Error' } }).as('getPlatformAnalyticsError');

    seedVisit('/analytics');
    cy.wait('@getPlatformAnalyticsError');
    cy.contains('Unable to load analytics', { timeout: 30000 }).should('be.visible');
    cy.contains('Retry').should('be.visible');
  });
});
