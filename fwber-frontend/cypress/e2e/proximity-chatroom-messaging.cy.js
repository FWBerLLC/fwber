describe('Proximity Chatroom Messaging', () => {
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

  const chatroom = {
    id: 202,
    name: 'Joined Group',
    description: 'A group for testing',
    type: 'venue',
    radius_meters: 100,
    member_count: 10,
    is_public: true,
    is_networking: true,
    is_social: true,
    owner_id: 2,
    distance_meters: 50,
    tags: ['test'],
    last_activity_at: new Date().toISOString()
  };

  const messages = [
    { id: 1, proximity_chatroom_id: 202, user_id: 2, content: 'Hello everyone!', message_type: 'text', created_at: new Date(Date.now() - 3600000).toISOString(), user: { id: 2, name: 'Other User' }, reactions: [], is_pinned: false },
    { id: 2, proximity_chatroom_id: 202, user_id: 1, content: 'Hi there!', message_type: 'text', created_at: new Date(Date.now() - 1800000).toISOString(), user: { id: 1, name: 'Test User' }, reactions: [{ emoji: '👍', count: 1 }], is_pinned: false }
  ];

  function seedVisit(path) {
    // Middleware cookie before navigation (see notifications.cy.js).
    // The old spec's auth_token=dev shortcut let real 403s through and
    // the app ejected to /login?reason=session_expired mid-type.
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(user));
        cy.stub(win.navigator.geolocation, 'getCurrentPosition').callsFake((cb) =>
          cb({ coords: { latitude: 40.7128, longitude: -74.0060 } })
        );
      }
    });
  }

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/proximity-chatrooms/202*', { statusCode: 200, body: chatroom }).as('getChatroom');
    cy.intercept('GET', '**/api/proximity-chatrooms/202/members*', {
      statusCode: 200,
      body: { data: [
        { id: 1, user_id: 1, name: 'Test User', role: 'member', user: { id: 1, name: 'Test User' } },
        { id: 2, user_id: 2, name: 'Other User', role: 'admin', user: { id: 2, name: 'Other User' } }
      ] }
    }).as('getMembers');
    cy.intercept('GET', '**/api/proximity-chatrooms/202/messages/pinned*', { statusCode: 200, body: [] }).as('getPinned');
    cy.intercept('GET', '**/api/proximity-chatrooms/202/messages/networking', { statusCode: 200, body: { data: [], total: 0 } }).as('getNetworkingMessages');
    cy.intercept('GET', '**/api/proximity-chatrooms/202/messages/social', { statusCode: 200, body: { data: [], total: 0 } }).as('getSocialMessages');
    cy.intercept('GET', '**/api/proximity-chatrooms/202/messages*', {
      statusCode: 200,
      body: { data: messages, total: 2, current_page: 1, last_page: 1 }
    }).as('getMessages');
    cy.intercept('POST', '**/api/proximity-chatrooms/202/messages', {
      statusCode: 201,
      body: { id: 3, proximity_chatroom_id: 202, user_id: 1, content: 'This is a new message', message_type: 'text', created_at: new Date().toISOString(), user: { id: 1, name: 'Test User' }, reactions: [], is_pinned: false }
    }).as('sendMessage');
  });

  it('loads chatroom and sends a message', () => {
    seedVisit('/proximity-chatrooms/202');
    cy.wait('@getChatroom');
    cy.contains('Joined Group').should('be.visible');
    cy.contains('10 members').should('be.visible');
    cy.contains('Hello everyone!').should('be.visible');
    cy.contains('Hi there!').should('be.visible');

    cy.get('input[placeholder="Type your message..."]').type('This is a new message');
    cy.contains('button', 'Send').click();
    cy.wait('@sendMessage').its('request.body').should('include', { content: 'This is a new message' });
    cy.contains('This is a new message').should('be.visible');
  });

  it('filters messages by tab', () => {
    // Tab filtering re-queries the same endpoint with ?type=networking.
    cy.intercept('GET', '**/api/proximity-chatrooms/202/messages*type=networking*', {
      statusCode: 200,
      body: { data: [], total: 0, current_page: 1, last_page: 1 }
    }).as('getNetworkingFiltered');

    seedVisit('/proximity-chatrooms/202');
    cy.wait('@getChatroom');
    cy.contains('button', 'Networking').click();
    cy.wait('@getNetworkingFiltered');
    cy.contains('No messages yet').should('be.visible');

    cy.contains('button', 'All Messages').click();
    cy.contains('Hello everyone!').should('be.visible');
  });
});
