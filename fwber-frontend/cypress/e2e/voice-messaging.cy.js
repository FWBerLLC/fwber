describe('Voice Messaging Flow', () => {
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

  beforeEach(() => {
    // Fallback beneath the specifics (see friends-full.cy.js).
    cy.intercept('**/api/**', { statusCode: 200, body: {} }).as('apiFallback');
    cy.intercept('GET', '**/api/security/keys*', { statusCode: 503, body: {} }).as('keysOff');
    cy.intercept('POST', '**/api/security/keys', { statusCode: 503, body: {} }).as('keysPostOff');
    cy.intercept('GET', '**/api/auth/me', { statusCode: 200, body: user }).as('getMe');
    cy.intercept('GET', '**/api/user', { statusCode: 200, body: { data: user } }).as('getUser');
    cy.intercept('GET', '**/api/matches/established', { statusCode: 200, body: { data: [conversation] } }).as('getConversations');
    cy.intercept('GET', '**/api/messages/2', { statusCode: 200, body: { messages: [] } }).as('getMessages');
    cy.intercept('POST', '**/api/messages', {
      statusCode: 201,
      body: { message: { id: 3, sender_id: 1, receiver_id: 2, content: '', message_type: 'audio', media_url: '/audio/test-voice.webm', created_at: new Date().toISOString() } }
    }).as('sendAudioMessage');
  });

  it('allows recording and sending a voice message', () => {
    // Middleware cookie before navigation (see notifications.cy.js).
    cy.visit('/login');
    cy.setCookie('fwber_auth', '1');
    cy.visit('/messages', {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('fwber_token', 'fake-token');
        win.localStorage.setItem('fwber_user', JSON.stringify(user));

        cy.stub(win.navigator.mediaDevices, 'getUserMedia').resolves({
          getTracks: () => [{ stop: () => {} }]
        });

        // Current AudioRecorder reads MediaRecorder.isTypeSupported and
        // recorder.mimeType; emit data BEFORE stop so the blob has chunks.
        win.MediaRecorder = class MockMediaRecorder {
          static isTypeSupported() { return true; }
          constructor(stream) {
            this.stream = stream;
            this.state = 'inactive';
            this.mimeType = 'audio/webm';
            this.ondataavailable = null;
            this.onstop = null;
          }
          start() { this.state = 'recording'; }
          stop() {
            this.state = 'inactive';
            if (this.ondataavailable) {
              this.ondataavailable({ data: new Blob(['fake audio data'], { type: 'audio/webm' }) });
            }
            if (this.onstop) this.onstop();
          }
        };
      }
    });

    cy.wait('@getConversations');
    cy.contains('Future Partner').should('be.visible').click();
    cy.wait('@getMessages');

    cy.get('button[title="Record Voice Message"]').click();
    cy.contains('Recording 0:0').should('be.visible');
    cy.wait(1100);

    // Stop title is "Stop & Review" in the current recorder.
    cy.get('button[title="Stop & Review"]').click();
    cy.get('audio').should('exist');
    cy.get('button[title="Send"]').should('be.visible');

    cy.get('button[title="Send"]').click();
    cy.wait('@sendAudioMessage');

    // Recorder returns to its idle mic state after a successful send.
    cy.get('button[title="Record Voice Message"]').should('be.visible');
  });
});
