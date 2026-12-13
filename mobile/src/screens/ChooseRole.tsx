import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../lib/auth";
import { Button, color, ErrorText } from "../ui";

/** After signing in, someone with several roles picks the one they work as. They can switch later in the menu. */
export default function ChooseRole() {
  const { profile, roles, chooseRole, signOut } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(id: string) {
    setBusy(id);
    setError(await chooseRole(id));
    setBusy(null);
  }

  return (
    <SafeAreaView style={s.page}>
      <ScrollView contentContainerStyle={s.body}>
        <Text style={s.title} accessibilityRole="header">
          Which role are you working as{profile ? `, ${profile.first_name}` : ""}?
        </Text>
        <Text style={s.sub}>{"You'll only see and do what that role allows. You can switch any time in the menu, without signing out."}</Text>
        <View style={s.list}>
          {roles.map((r) => (
            <View key={r.role_id} style={{ gap: 4 }}>
              <Button label={r.name} busy={busy === r.role_id} disabled={busy !== null} onPress={() => void pick(r.role_id)} />
              <Text style={s.where}>{r.branches ?? "All branches"}</Text>
            </View>
          ))}
          {error && <ErrorText>{error}</ErrorText>}
        </View>
        <Button label="Sign out" onPress={() => void signOut()} />
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.page },
  body: { flexGrow: 1, justifyContent: "center", padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: "700", color: color.text },
  sub: { fontSize: 15, color: color.muted },
  list: { gap: 16, marginVertical: 16, backgroundColor: color.white, borderRadius: 14, borderWidth: 1, borderColor: color.line, padding: 18 },
  where: { fontSize: 13, color: color.muted, textAlign: "center" },
});
