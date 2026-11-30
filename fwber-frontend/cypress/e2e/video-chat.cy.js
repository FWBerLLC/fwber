describe('Video Chat Flow', () => {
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

  const conversation = {
    id: 101,
    user1_id: 1,
    user2_id: 2,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    last_message: null,
    other_user: {
      id: 2,
      email: 'partner@example.com',
      profile: {
        display_name: 'Future Partner',
        age: 25,
        photos: [{ id: 2, url: '/images/test-avatar.svg', is_private: false, is_primary: true }]
      }
    }
  };

  function seedVisit(path, mediaStub) {
    // Middleware cookie before navigation (see notifications.cy.js).
    // Incoming calls arrive over Socket.io and cannot be fabricated in
    // the harness; this spec covers initiation + camera failure, which
    // are the paths a user can drive without a second peer.
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit(path, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(user));

        win.RTCPeerConnection = class MockRTCPeerConnection {
          constructor() {
            this.localDescription = null;
            this.remoteDescription = null;
            this.iceConnectionState = 'new';
            this.signalingState = 'stable';
            this.onicecandidate = null;
            this.ontrack = null;
            this.onnegotiationneeded = null;
          }
          createOffer() { return Promise.resolve({ type: 'offer', sdp: 'mock-sdp' }); }
          createAnswer() { return Promise.resolve({ type: 'answer', sdp: 'mock-sdp' }); }
          setLocalDescription(desc) { this.localDescription = desc; return Promise.resolve(); }
          setRemoteDescription(desc) { this.remoteDescription = desc; return Promise.resolve(); }
          addTrack() {}
          addIceCandidate() { return Promise.resolve(); }
          close() {}
        };
        win.RTCSessionDescription = class { constructor(init) { Object.assign(this, init); } };

        if (mediaStub) mediaStub(win);
      }
    });
  }

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/security/keys*', { statusCode: 503, body: {} }).as('keysOff');
    cy.intercept('POST', '**/api/security/keys', { statusCode: 503, body: {} }).as('keysPostOff');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/matches/established', { statusCode: 200, body: { data: [conversation] } }).as('getConversations');
    cy.intercept('GET', '**/api/messages/2', { statusCode: 200, body: { messages: [] } }).as('getMessages');
    cy.intercept('POST', '**/api/video/initiate', {
      statusCode: 201,
      body: { call_id: 'call-123', status: 'initiated' }
    }).as('initiateCall');
    cy.intercept('POST', '**/api/video/signal', { statusCode: 200, body: { success: true } }).as('sendSignal');
    cy.intercept('PUT', '**/api/video/*/status', { statusCode: 200, body: { success: true } }).as('updateCallStatus');
  });

  function openThread(win) {
    cy.wait('@getConversations');
    cy.contains('Future Partner').should('be.visible').click();
    cy.wait('@getMessages');
  }

  it('allows initiating a video call', () => {
    seedVisit('/messages', (win) => {
      const canvas = win.document.createElement('canvas');
      cy.stub(win.navigator.mediaDevices, 'getUserMedia').resolves(canvas.captureStream());
    });
    openThread();

    cy.get('button[title="Video Call"]').should('be.visible').click();
    cy.get('[role="dialog"]').should('be.visible');
    cy.contains('Calling Future Partner...').should('be.visible');
    cy.wait('@initiateCall');
    cy.get('video').should('have.length.at.least', 1);

    cy.get('button[aria-label="End video call"]').click();
    cy.contains('Calling Future Partner...').should('not.exist');
  });

  it('handles camera permission denial gracefully', () => {
    seedVisit('/messages', (win) => {
      cy.stub(win.navigator.mediaDevices, 'getUserMedia').rejects(new Error('Permission denied'));
    });
    openThread();

    cy.get('button[title="Video Call"]').should('be.visible').click();
    cy.get('[role="dialog"]').should('be.visible');
    cy.contains('Could not access camera/microphone').should('be.visible');
  });
});
