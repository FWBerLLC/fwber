'use client';

/**
 * Bridges the native Expo push token (from the React Native shell) into the
 * authenticated web session so it can be persisted via the push subscription API.
 *
 * WHY THIS DESIGN:
 * The mobile shell (`mobile/app/index.js`) obtains the Expo push token via
 * `Notifications.getExpoPushTokenAsync()` and injects it into the WebView via
 * `window.handleNativeExpoPushToken()`. This component picks it up and forwards
 * it to `POST /api/notifications/subscribe` with the user's JWT.
 *
 * The token is stored in `push_subscriptions` with `content_encoding='expo'` to
 * distinguish it from browser Web Push subscriptions (aes128gcm). This lets the
 * backend's notification dispatcher branch on encoding when sending:
 * - `aes128gcm` -> standard Web Push (VAPID/FCM)
 * - `expo` -> Expo's push API (`https://exp.host/--/api/v2/push/send`)
 *
 * Token refresh: Expo push tokens can change on app reinstall or OS upgrade.
 * The `subscribe` endpoint uses `upsert` on the unique `endpoint` column, so
 * re-registering the same token is idempotent. A changed token creates a new
 * row; stale rows are pruned by the existing cleanup job.
 */

import { useEffect } from 'react';
import { useAuth } from '@/lib/auth-context';

export default function NativeExpoPushTokenBridge() {
    const { token, isAuthenticated } = useAuth();

    useEffect(() => {
        // Only register when authenticated — the subscribe endpoint requires a JWT.
        if (!isAuthenticated || !token) return;

        (window as any).handleNativeExpoPushToken = async (expoToken: string) => {
            if (!expoToken || typeof expoToken !== 'string') return;

            try {
                const res = await fetch('/api/notifications/subscribe', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${token}`,
                    },
                    // Shape the Expo token as a subscription object the backend accepts:
                    // endpoint = the Expo token itself (unique identifier),
                    // content_encoding = 'expo' marks the delivery channel.
                    body: JSON.stringify({
                        subscription: {
                            endpoint: expoToken,
                            keys: {},
                            contentEncoding: 'expo',
                        },
                    }),
                });

                if (res.ok) {
                    console.log('[ExpoPush] Token persisted to backend');
                } else {
                    console.warn('[ExpoPush] Backend rejected token:', res.status);
                }
            } catch (err) {
                console.warn('[ExpoPush] Failed to persist token:', err);
            }
        };

        return () => {
            delete (window as any).handleNativeExpoPushToken;
        };
    }, [token, isAuthenticated]);

    return null; // This component has no UI — it is a bridge only.
}
