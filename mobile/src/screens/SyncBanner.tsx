import { useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { dismissFailed, onSyncStatus, syncStatus } from "../lib/outbox";
import { color } from "../ui";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Top of Home: offline, changes waiting or being sent, and changes the server refused. Hidden when all is sent. */
export default function SyncBanner() {
  const { online, pending, failed, syncing } = useSyncExternalStore(onSyncStatus, syncStatus);
  if (online && pending === 0 && failed.length === 0) return null;

  return (
    <View style={s.wrap}>
      {!online ? (
        <Text style={s.text} accessibilityLiveRegion="polite">
          <Text style={s.strong}>No internet. </Text>
          {pending ? `${plural(pending, "change")} saved on this phone. ` : "What you do is saved on this phone. "}
          {"It sends by itself when you're back online."}
        </Text>
      ) : pending > 0 ? (
        <Text style={s.text} accessibilityLiveRegion="polite">
          {syncing ? `Sending ${plural(pending, "saved change")}…` : `${plural(pending, "change")} waiting to send.`}
        </Text>
      ) : null}
      {failed.map((f) => (
        <View key={f.id} style={s.failed}>
          <Text style={[s.text, s.flex]}>
            <Text style={s.strong}>Not saved: {f.label}. </Text>
            {f.error}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Dismiss: ${f.label}`} onPress={() => void dismissFailed(f.id)} style={s.dismiss}>
            <Text style={s.dismissText}>OK</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: color.warn, backgroundColor: color.warnSoft },
  text: { fontSize: 14, color: color.warn, lineHeight: 20 },
  strong: { fontWeight: "700" },
  failed: { flexDirection: "row", alignItems: "center", gap: 8 },
  flex: { flex: 1 },
  dismiss: { minWidth: 48, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: 8, borderWidth: 1, borderColor: color.warn },
  dismissText: { fontSize: 14, fontWeight: "700", color: color.warn },
});
