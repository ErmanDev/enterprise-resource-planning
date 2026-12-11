import { useState, useSyncExternalStore } from "react";
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../lib/auth";
import { isOnline, onOnlineChange } from "../lib/net";
import { Button, color, ErrorText, Field } from "../ui";

export default function SignIn() {
  const { signIn, notice } = useAuth();
  const online = useSyncExternalStore(onOnlineChange, isOnline);
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!loginId.trim() || !password) return setError("Enter your login ID and password.");
    setBusy(true);
    setError(null);
    const err = await signIn(loginId, password);
    if (err) {
      setError(err === "Invalid login credentials" ? "Wrong login ID or password." : err);
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={s.page}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          <Image source={require("../../assets/logo.png")} style={s.logo} accessibilityLabel="PB Agroventure" />
          <Text style={s.title} accessibilityRole="header">
            Panoy Balutan IBMS
          </Text>
          <Text style={s.sub}>Sign in with your employee account</Text>

          {notice && <Text style={s.notice}>{notice}</Text>}
          {!online && (
            <Text style={s.notice}>
              {"No internet. You can still sign in if you signed in on this phone with internet in the last 7 days. What you do is saved here and sent when you're back online."}
            </Text>
          )}

          <View style={s.form}>
            <Field
              label="Login ID"
              placeholder="EMP-0004"
              value={loginId}
              onChangeText={setLoginId}
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="username"
              textContentType="username"
            />
            <Field
              label="Password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="current-password"
              textContentType="password"
              onSubmitEditing={() => void submit()}
            />
            {error && <ErrorText>{error}</ErrorText>}
            <Button label="Sign in" variant="primary" busy={busy} onPress={() => void submit()} />
          </View>

          <Text style={s.help}>Your login ID is your employee number (EMP-…). No login yet, or forgot your password? Ask HR.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.page },
  body: { flexGrow: 1, justifyContent: "center", padding: 24, gap: 6 },
  logo: { alignSelf: "center", width: 112, height: 112, borderRadius: 24 },
  title: { textAlign: "center", fontSize: 22, fontWeight: "700", color: color.text, marginTop: 12 },
  sub: { textAlign: "center", fontSize: 15, color: color.muted },
  form: { gap: 16, marginTop: 20, backgroundColor: color.white, borderRadius: 14, borderWidth: 1, borderColor: color.line, padding: 18 },
  notice: { fontSize: 14, lineHeight: 20, color: color.warn, backgroundColor: color.warnSoft, borderWidth: 1, borderColor: color.warn, borderRadius: 12, padding: 12, marginTop: 16 },
  help: { textAlign: "center", fontSize: 13, color: color.muted, marginTop: 16 },
});
