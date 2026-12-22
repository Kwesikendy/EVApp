import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  PermissionsAndroid,
  Platform,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import { WebView } from 'react-native-webview';
import { CLOUD_BACKEND_URL } from './api';
import { XChargeMarkNative } from './XChargeLogoNative';

const APP_URL = CLOUD_BACKEND_URL;
const NativeWebView = WebView as unknown as React.ComponentType<any>;

function WilpowerShell() {
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<any>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    StatusBar.setBarStyle('light-content');
    if (Platform.OS === 'android') {
      StatusBar.setBackgroundColor('#07110B');
    }

    // Request permissions sequentially so Android never drops the second OS dialog
    (async () => {
      try {
        await Location.requestForegroundPermissionsAsync();
      } catch {}
      if (Platform.OS === 'android') {
        try {
          const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA);
          if (!already) {
            await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
              title: 'Wilpower Camera Permission',
              message: 'Allow Wilpower to use your camera to scan EV charger QR stickers.',
              buttonPositive: 'Allow',
              buttonNegative: 'Not now',
            });
          }
        } catch {}
      }
    })();
  }, []);

  const notifyWebViewCameraPermission = (granted: boolean, status: string) => {
    const js = `
      (function() {
        window.dispatchEvent(new CustomEvent('wilpower-camera-permission', {
          detail: ${JSON.stringify({ granted, status })}
        }));
      })();
      true;
    `;
    webViewRef.current?.injectJavaScript(js);
  };

  const handleWebViewMessage = async (event: { nativeEvent: { data?: string } }) => {
    const raw = event?.nativeEvent?.data;
    if (!raw) return;
    let payload: any = null;
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    if (payload?.type === 'REQUEST_CAMERA_PERMISSION') {
      if (Platform.OS === 'android') {
        try {
          const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA);
          if (already) {
            notifyWebViewCameraPermission(true, 'granted');
            return;
          }
          const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
            title: 'Wilpower Camera Permission',
            message: 'Allow Wilpower to use your camera to scan EV charger QR stickers.',
            buttonPositive: 'Allow',
            buttonNegative: 'Deny',
          });
          notifyWebViewCameraPermission(result === PermissionsAndroid.RESULTS.GRANTED, String(result));
        } catch {
          notifyWebViewCameraPermission(false, 'error');
        }
      } else {
        notifyWebViewCameraPermission(true, 'ios_webview');
      }
      return;
    }
    if (payload?.type === 'OPEN_APP_SETTINGS') {
      Linking.openSettings().catch(() => {});
    }
  };

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack]);

  const handleNavigationStateChange = (navState: { canGoBack: boolean }) => {
    setCanGoBack(navState.canGoBack);
  };

  const handleShouldStartLoad = (request: { url: string }) => {
    const { url } = request;
    if (!url) return false;
    if (
      url.startsWith('tel:') ||
      url.startsWith('mailto:') ||
      url.startsWith('whatsapp:') ||
      url.startsWith('https://wa.me/') ||
      url.startsWith('https://maps.google.com') ||
      url.startsWith('https://www.google.com/maps')
    ) {
      Linking.openURL(url).catch(() => {});
      return false;
    }
    return true;
  };

  const handleRetry = () => {
    setHasError(false);
    setIsLoading(true);
    webViewRef.current?.reload();
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <NativeWebView
        ref={webViewRef}
        source={{ uri: APP_URL }}
        style={styles.webview}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        geolocationEnabled={true}
        allowsInlineMediaPlayback={true}
        mediaPlaybackRequiresUserAction={false}
        mediaCapturePermissionGrantType="grant"
        onMessage={handleWebViewMessage}
        pullToRefreshEnabled={true}
        contentInsetAdjustmentBehavior="never"
        injectedJavaScriptBeforeContentLoaded={`
          (function() {
            var style = document.createElement('style');
            style.innerHTML = ':root { --sat: 0px !important; --sab: 0px !important; }';
            document.documentElement.appendChild(style);
          })();
          true;
        `}
        startInLoadingState={true}
        mixedContentMode="compatibility"
        thirdPartyCookiesEnabled={true}
        sharedCookiesEnabled={true}
        onNavigationStateChange={handleNavigationStateChange}
        onShouldStartLoadWithRequest={handleShouldStartLoad}
        onLoadStart={() => {
          setHasError(false);
        }}
        onLoadEnd={() => {
          setIsLoading(false);
        }}
        onError={() => {
          setIsLoading(false);
          setHasError(true);
        }}
        onHttpError={(syntheticEvent: { nativeEvent: { statusCode: number; url?: string } }) => {
          const { statusCode, url = '' } = syntheticEvent.nativeEvent;
          // Only show full-screen error overlay for top-level document failures, never background API/SSE hiccups
          if (statusCode >= 500 && !url.includes('/api/')) {
            setIsLoading(false);
            setHasError(true);
          }
        }}
      />

      {isLoading && !hasError && (
        <View style={styles.loadingOverlay} pointerEvents="none">
          <XChargeMarkNative size={56} />
          <Text style={styles.loadingTitle}>Wilpower</Text>
          <ActivityIndicator size="small" color="#BDF22E" style={{ marginTop: 12 }} />
        </View>
      )}

      {hasError && (
        <View style={styles.errorOverlay}>
          <XChargeMarkNative size={56} />
          <Text style={styles.errorTitle}>Connection Unavailable</Text>
          <Text style={styles.errorText}>
            Unable to reach Wilpower servers. Check your internet connection and try again.
          </Text>
          <TouchableOpacity style={styles.retryButton} onPress={handleRetry} activeOpacity={0.85}>
            <Text style={styles.retryText}>Retry Connection</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <WilpowerShell />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#07110B',
  },
  webview: {
    flex: 1,
    backgroundColor: '#07110B',
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#07110B',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingTitle: {
    marginTop: 14,
    fontSize: 22,
    fontWeight: '800',
    color: '#F8FBF4',
    letterSpacing: -0.5,
  },
  errorOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#07110B',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  errorTitle: {
    marginTop: 16,
    fontSize: 20,
    fontWeight: '700',
    color: '#F8FBF4',
  },
  errorText: {
    marginTop: 8,
    fontSize: 14,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 20,
  },
  retryButton: {
    marginTop: 20,
    backgroundColor: '#BDF22E',
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 12,
  },
  retryText: {
    color: '#07110B',
    fontWeight: '700',
    fontSize: 14,
  },
});
