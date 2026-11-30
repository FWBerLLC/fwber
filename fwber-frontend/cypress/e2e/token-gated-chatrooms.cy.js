describe('Token-Gated Chatrooms', () => {
  const user = {
    id: 1,
    name: 'Rich User',
    email: 'rich@example.com',
    token_balance: 1000,
    emailVerifiedAt: new Date().toISOString(),
    onboarding_completed_at: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    profile: {
      displayName: 'Rich User',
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
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(user));
      }
    });
  }

  const gatedRoom = {
    chatroom: { id: 99, name: 'Exclusive VIP Lounge', token_entry_fee: 50, type: 'interest', member_count: 5 },
    messages: { data: [] },
    is_member: false,
    preview_mode: true
  };

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/chatrooms/categories', { statusCode: 200, body: ['Luxury', 'Social'] }).as('getCategories');
    cy.intercept('GET', '**/api/chatrooms/99', { statusCode: 200, body: gatedRoom }).as('getChatroom');
    cy.intercept('GET', '**/api/chatrooms/99/messages*', { statusCode: 200, body: { data: [] } }).as('getMessages');
    cy.intercept('GET', '**/api/chatrooms/99/members', { statusCode: 200, body: { data: [] } }).as('getMembers');
  });

  it('allows creating a token-gated chatroom', () => {
    cy.intercept('POST', '**/api/chatrooms', {
      statusCode: 201,
      body: { id: 99, name: 'Exclusive VIP Lounge', token_entry_fee: 50, type: 'interest' }
    }).as('createChatroom');

    seedVisit('/chatrooms/create');
    cy.get('input[name="name"]').type('Exclusive VIP Lounge');
    cy.get('textarea[name="description"]').type('Only for the elite.');
    cy.get('select[name="type"]').select('interest');
    cy.get('select[name="category"]').select('Luxury');
    cy.get('input[name="token_entry_fee"]').type('50');
    cy.contains('button', 'Create Chatroom').click();

    cy.wait('@createChatroom').its('request.body').should('include', {
      name: 'Exclusive VIP Lounge',
      type: 'interest',
      token_entry_fee: 50
    });
    cy.url().should('include', '/chatrooms/99');
  });

  it('shows pay-to-join overlay for non-members', () => {
    seedVisit('/chatrooms/99');
    cy.wait('@getChatroom');
    cy.contains('Join to Chat').should('be.visible');
    cy.contains('This chatroom requires an entry fee of 50 tokens').should('be.visible');
    cy.contains('button', 'Pay & Join').should('be.visible');
  });

  it('processes payment and join successfully', () => {
    let joined = false;
    cy.intercept('POST', '**/api/chatrooms/99/join', (req) => {
      joined = true;
      req.reply({ statusCode: 200, body: { message: 'Successfully joined chatroom' } });
    }).as('joinChatroom');
    cy.intercept('GET', '**/api/chatrooms/99', (req) => {
      req.reply({ statusCode: 200, body: joined ? { ...gatedRoom, is_member: true, preview_mode: false } : gatedRoom });
    }).as('getChatroomDynamic');

    seedVisit('/chatrooms/99');
    cy.contains('button', 'Pay & Join').click();
    cy.wait('@joinChatroom');
    cy.contains('Join to Chat').should('not.exist');
  });
});
