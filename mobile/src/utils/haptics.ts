/**
 * Native and Web Vibration / Haptic Feedback Helper
 * Uses navigator.vibrate when available (supported natively on Android WebView)
 */
export const haptics = {
  // Heavy vibration pattern for incoming ride dispatch offers
  rideIncoming: () => {
    try {
      if ('vibrate' in navigator) {
        navigator.vibrate([200, 100, 200, 100, 400]);
      }
    } catch {
      // Ignored if unsupported
    }
  },

  // Double pulse for successful PIN verification or ride completion
  success: () => {
    try {
      if ('vibrate' in navigator) {
        navigator.vibrate([80, 50, 120]);
      }
    } catch {
      // Ignored if unsupported
    }
  },

  // Quick light tap for button presses and tab changes
  tap: () => {
    try {
      if ('vibrate' in navigator) {
        navigator.vibrate(30);
      }
    } catch {
      // Ignored if unsupported
    }
  },

  // Warning pulse for invalid PIN or errors
  error: () => {
    try {
      if ('vibrate' in navigator) {
        navigator.vibrate([150, 100, 150]);
      }
    } catch {
      // Ignored if unsupported
    }
  },
};
