describe('ML Content Generation E2E Test', () => {
  const user = {
    id: 1,
    name: 'AI Test User',
    email: 'ai-test@example.com',
    emailVerifiedAt: new Date().toISOString(),
    onboarding_completed_at: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    profile: {
      displayName: 'AI Test User',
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

  function seedVisit(path) {
    // Middleware cookie before navigation (see notifications.cy.js).
    // The old spec drove real register/login forms against mocked auth,
    // which the current AuthContext rejects (session_expired redirect).
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(user));
      }
    });
  }

  const bioBody = {
    success: true,
    data: {
      suggestions: [
        { content: 'I love hiking and exploring new places. Looking for a partner in crime!', confidence: 0.95, safety_score: 0.99, provider: 'OpenAI' }
      ]
    }
  };

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('POST', '**/api/content/generate-bio', { statusCode: 200, body: bioBody }).as('generateProfile');
  });

  function openBuilder() {
    seedVisit('/content-generation');
    cy.contains('h1', 'AI Content Generation').should('be.visible');
    cy.get('[data-testid="personality-extroverted"]').click();
    cy.get('[data-testid="interest-travel"]').click();
    cy.get('[data-testid="goals-textarea"]').type('Looking for someone to share adventures with!');
    cy.get('[data-testid="style-casual"]').click();
  }

  it('generates, selects, and rates an AI profile bio end-to-end', () => {
    cy.intercept('POST', '**/api/content-generation/feedback', {
      statusCode: 200,
      body: { success: true, message: 'Feedback submitted successfully', feedback_id: 'fb_123', submitted_at: new Date().toISOString() }
    }).as('submitFeedback');

    openBuilder();
    cy.get('[data-testid="generate-btn"]').should('not.be.disabled').click();
    cy.wait('@generateProfile');

    cy.get('[data-testid="suggestion-item"]').should('have.length.greaterThan', 0);
    cy.get('[data-testid="suggestion-item"]').first().within(() => {
      cy.get('[data-testid="suggestion-content"]').should('not.be.empty');
      cy.get('[data-testid="confidence-score"]').should('contain', '%');
      cy.get('[data-testid="safety-score"]').should('contain', '%');
      cy.get('[data-testid="provider-badge"]').should(($span) => {
        expect($span.text().trim()).to.be.oneOf(['OpenAI', 'Gemini']);
      });
      cy.contains('button', 'Select').click();
    });
    cy.get('[data-testid="selected-profile"]').should('be.visible');
    cy.get('[data-testid="selected-content"]').should('not.be.empty');

    cy.get('[data-testid="suggestion-item"]').first().within(() => {
      cy.get('[data-testid="rating-5"]').click();
    });
    cy.wait('@submitFeedback');
    cy.get('[data-testid="feedback-success"]').should('be.visible');
  });

  it('optimizes content in the Smart Editor', () => {
    cy.intercept('POST', '**/api/content-generation/optimize', {
      statusCode: 200,
      body: {
        success: true,
        data: {
          original: 'hey, i like hiking and stuff. want to hang out sometime?',
          optimized: 'Hello! I enjoy hiking and outdoor activities. Would you like to hang out sometime?',
          improvements: { clarity: ['Improved grammar'] },
          overall_score: 0.9,
          optimization_types: ['clarity'],
          timestamp: new Date().toISOString()
        }
      }
    }).as('optimizeContent');

    seedVisit('/content-generation');
    cy.get('[data-testid="editor-tab"]').click();
    cy.get('[data-testid="smart-editor"]').should('be.visible');

    const testContent = 'hey, i like hiking and stuff. want to hang out sometime?';
    cy.get('[data-testid="content-textarea"]').type(testContent);
    cy.get('[data-testid="character-count"]').should('contain', String(testContent.length));
    cy.get('[data-testid="quality-analysis"]').should('be.visible');
    cy.get('[data-testid="readability-score"]').should('contain', '%');

    cy.contains('button', 'Optimize Content').click();
    cy.wait('@optimizeContent');
    cy.get('[data-testid="optimized-content"]').should('be.visible');
    cy.get('[data-testid="optimized-text"]').should('not.be.empty');
    cy.get('[data-testid="improvement-suggestions"]').should('be.visible');

    cy.contains('button', 'Apply Optimization').click();
    cy.get('[data-testid="content-textarea"]').should('have.value', 'Hello! I enjoy hiking and outdoor activities. Would you like to hang out sometime?');
  });

  it('generates conversation starters and copies one', () => {
    cy.intercept('POST', '**/api/content/generate-starters', {
      statusCode: 200,
      body: {
        success: true,
        data: { suggestions: [{ content: 'What is your favorite travel destination?', engagement_score: 0.9, tone: 'casual' }] }
      }
    }).as('generateStarters');

    seedVisit('/content-generation');
    cy.get('[data-testid="conversation-tab"]').click();
    cy.get('[data-testid="conversation-type"]').select('casual');
    cy.get('[data-testid="target-interests"]').type('travel, music, food');
    cy.get('[data-testid="conversation-hints"]').type('shared love for adventure');
    cy.contains('button', 'Generate Starters').click();
    cy.wait('@generateStarters');

    // The starter card has no testid of its own; content/engagement do.
    cy.get('[data-testid="starter-content"]').first().should('contain', 'What is your favorite travel destination?');
    cy.get('[data-testid="engagement-score"]').first().should('contain', '%');
    cy.contains('button', 'Use This').click();
    cy.get('[data-testid="copied-starter"]').should('be.visible');
  });

  it('handles AI provider failures gracefully', () => {
    cy.intercept('POST', '**/api/content/generate-bio', {
      statusCode: 500,
      body: { error: 'AI service temporarily unavailable' }
    }).as('profileGenerationFailure');

    openBuilder();
    cy.get('[data-testid="generate-btn"]').should('not.be.disabled').click();
    cy.wait('@profileGenerationFailure');

    cy.get('[data-testid="generation-error"]').should('be.visible');
    cy.get('[data-testid="error-message"]').should('contain', 'temporarily unavailable');
    cy.contains('button', 'Try Again').should('be.visible');
  });
});
