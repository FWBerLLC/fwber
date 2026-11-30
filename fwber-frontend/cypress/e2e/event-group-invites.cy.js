describe('Event Group Invitations', () => {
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

  const eventBody = {
    id: 1,
    title: 'Group Party',
    description: 'A party for groups.',
    starts_at: '2027-12-31T20:00:00Z',
    ends_at: '2028-01-01T02:00:00Z',
    location_name: 'The Club',
    status: 'upcoming',
    attendees_count: 10,
    max_attendees: 100,
    price: 0,
    token_cost: 0,
    chatroom_id: null,
    attendees: []
  };

  const groupsBody = {
    data: [
      { id: 101, name: 'Weekend Hikers', icon: null, member_count: 15 },
      { id: 102, name: 'Book Club', icon: 'https://via.placeholder.com/40', member_count: 5 }
    ],
    meta: { current_page: 1, from: 1, last_page: 1, per_page: 15, to: 2, total: 2 }
  };

  function seedVisit(path) {
    // Middleware cookie before navigation (see notifications.cy.js).
    // (The old spec's auth_token=dev bypass is not the seeded path.)
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(user));
      }
    });
  }

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/matches/established', { statusCode: 200, body: { data: [] } }).as('getMatches');
    cy.intercept('GET', '**/api/events/1', { statusCode: 200, body: eventBody }).as('getEvent');
    cy.intercept('GET', '**/api/groups/my-groups', { statusCode: 200, body: groupsBody }).as('getMyGroups');
    cy.intercept('POST', '**/api/events/1/invite', (req) => {
      if (req.body.group_id) {
        req.reply({ statusCode: 201, body: { message: 'Invitations sent to 14 group members.', count: 14 } });
      } else {
        req.reply({ statusCode: 400, body: { message: 'Invalid payload' } });
      }
    }).as('inviteGroup');
  });

  it('allows inviting an entire group to the event', () => {
    seedVisit('/events/1');
    cy.wait('@getEvent');
    cy.contains('Group Party').should('be.visible');

    cy.contains('button', 'Invite').click();
    cy.contains('h2', 'Invite to Event').should('be.visible');

    // The modal re-renders when the friends tab finishes loading, which
    // detaches the tab buttons mid-click; wait for that settle first.
    cy.contains('Loading friends...').should('not.exist');
    cy.contains('button', 'My Groups').click({ force: true });
    cy.wait('@getMyGroups');

    cy.contains('Weekend Hikers').should('be.visible');
    cy.contains('15 members').should('be.visible');
    cy.contains('Book Club').should('be.visible');

    // First Invite Group button belongs to Weekend Hikers (list order).
    // (Selecting via the row's parents() chain raced a modal re-render.)
    cy.get('button[aria-label="Invite Group"]').first().click();

    cy.wait('@inviteGroup').its('request.body').should('deep.equal', { group_id: 101 });

    cy.contains('div', 'Weekend Hikers')
      .parents('.flex.items-center.justify-between')
      .find('button')
      .should('have.attr', 'aria-label', 'Invited');

    cy.get('button[aria-label="Close"]').click();
    cy.contains('Invite to Event').should('not.exist');
  });

  it('handles empty groups state', () => {
    cy.intercept('GET', '**/api/groups/my-groups', {
      statusCode: 200,
      body: { data: [], meta: { total: 0 } }
    }).as('getEmptyGroups');

    seedVisit('/events/1');
    cy.wait('@getEvent');
    cy.contains('button', 'Invite').click();
    cy.contains('Loading friends...').should('not.exist');
    cy.contains('button', 'My Groups').click({ force: true });
    cy.wait('@getEmptyGroups');
    cy.contains('No groups found to invite.').should('be.visible');
  });
});
