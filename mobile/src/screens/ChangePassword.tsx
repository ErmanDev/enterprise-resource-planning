import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../lib/auth";
import { Button, color, ErrorText, Field } from "../ui";

const MIN_LENGTH = 8; // matches minimum_password_length in server/supabase/config.jsonc

/** Shown when HR gave a temporary password: the person picks their own before anything else. */
export default function ChangePassword() {
  const { changePassword, signOut } = useAuth();
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (pw.length < MIN_LENGTH) return setError(`Use at least ${MIN_LENGTH} characters.`);
    if (pw !== again) return setError("The two passwords don't match.");
    setBusy(true);
    const err = await changePassword(pw);
    setBusy(false);
    if (err) setError(err);
  }

  return (
    <SafeAreaView style={s.page}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          <Text style={s.title} accessibilityRole="header">
            Choose your own password
          </Text>
          <Text style={s.sub}>HR gave you a temporary password. Set a new one only you know before you continue.</Text>
          <View style={s.form}>
            <Field label="New password" value={pw} onChangeText={setPw} secureTextEntry autoComplete="new-password" textContentType="newPassword" />
            <Field
              label="Type it again"
              value={again}
              onChangeText={setAgain}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              onSubmitEditing={() => void submit()}
            />
            {error && <ErrorText>{error}</ErrorText>}
            <Button label="Save password" variant="primary" busy={busy} onPress={() => void submit()} />
            <Button label="Sign out" onPress={() => void signOut()} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.page },
  body: { flexGrow: 1, justifyContent: "center", padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: "700", color: color.text },
  sub: { fontSize: 15, color: color.muted },
  form: { gap: 16, marginTop: 16, backgroundColor: color.white, borderRadius: 14, borderWidth: 1, borderColor: color.line, padding: 18 },
});
