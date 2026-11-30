describe('Proximity Chatrooms', () => {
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

  const mockChatrooms = {
    data: [
      { id: 1, name: 'Tech Meetup', description: 'A meetup for tech enthusiasts', type: 'networking', latitude: 40.7128, longitude: -74.0060, radius_meters: 1000, member_count: 15, distance_meters: 50, is_public: true, last_activity_at: new Date().toISOString() },
      { id: 2, name: 'Coffee Social', description: 'Casual coffee chat', type: 'social', latitude: 40.7130, longitude: -74.0050, radius_meters: 500, member_count: 5, distance_meters: 150, is_public: true, last_activity_at: new Date().toISOString() }
    ],
    user_location: { latitude: 40.7128, longitude: -74.0060 },
    search_radius: 1000
  };

  function seedVisit(path) {
    // Middleware cookie before navigation (see notifications.cy.js).
    // Without seeded auth this page renders "Authentication Required",
    // which is why the old spec never saw the list.
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(user));
        cy.stub(win.navigator.geolocation, 'getCurrentPosition').callsFake((cb) =>
          cb({ coords: { latitude: 40.7128, longitude: -74.0060, accuracy: 10 } })
        );
      }
    });
  }

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/proximity-chatrooms/nearby*', { statusCode: 200, body: mockChatrooms }).as('getChatrooms');
  });

  it('shows loading state initially', () => {
    // Delay the nearby response so the loading copy is observable.
    cy.intercept('GET', '**/api/proximity-chatrooms/nearby*', { delay: 1500, statusCode: 200, body: mockChatrooms }).as('getChatroomsSlow');
    seedVisit('/proximity-chatrooms');
    cy.contains('Finding nearby chatrooms...').should('be.visible');
    cy.wait('@getChatroomsSlow');
  });

  it('loads and displays nearby chatrooms', () => {
    seedVisit('/proximity-chatrooms');
    cy.wait('@getChatrooms');
    cy.contains('Tech Meetup').should('be.visible');
    cy.contains('A meetup for tech enthusiasts').should('be.visible');
    cy.contains('networking').should('be.visible');
    cy.contains('15 members').should('be.visible');
    cy.contains('Coffee Social').should('be.visible');
    cy.contains('Casual coffee chat').should('be.visible');
    cy.contains('social').should('be.visible');
    cy.contains('5 members').should('be.visible');
  });

  it('allows filtering by type', () => {
    cy.intercept('GET', '**/api/proximity-chatrooms/nearby*type=networking*', {
      statusCode: 200,
      body: { ...mockChatrooms, data: [mockChatrooms.data[0]] }
    }).as('getNetworkingChatrooms');

    seedVisit('/proximity-chatrooms');
    cy.wait('@getChatrooms');
    cy.contains('label', 'Type').next('select').select('networking');
    cy.wait('@getNetworkingChatrooms');
    cy.contains('Tech Meetup').should('be.visible');
    cy.contains('Coffee Social').should('not.exist');
  });

  it('shows create chatroom modal', () => {
    seedVisit('/proximity-chatrooms');
    cy.wait('@getChatrooms');
    cy.contains('button', 'Create Chatroom').click();
    cy.contains('Create Proximity Chatroom').should('be.visible');
    cy.get('input[name="name"]').should('be.visible');
    cy.get('textarea[name="description"]').should('be.visible');
  });
});
