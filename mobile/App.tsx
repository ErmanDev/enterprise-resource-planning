import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "./src/lib/auth";
import ChangePassword from "./src/screens/ChangePassword";
import Home from "./src/screens/Home";
import SignIn from "./src/screens/SignIn";
import { color } from "./src/ui";

export default function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <Gate />
      </AuthProvider>
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
}

// shortcut: one screen behind a sign-in gate, no router; add Expo Router (see AGENTS.md) with the second screen.
function Gate() {
  const { loading, session, profile, mustChangePassword } = useAuth();
  if (loading || (session && !mustChangePassword && profile === undefined)) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: color.page }}>
        <ActivityIndicator color={color.brand} />
      </View>
    );
  }
  if (!session) return <SignIn />;
  if (mustChangePassword) return <ChangePassword />;
  // Keyed by user: a different person signing in on this phone starts with empty screens.
  return <Home key={session.user.id} />;
}
