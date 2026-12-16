import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { MyRole } from "../lib/auth";
import { onNewMessage } from "../lib/live";
import { core } from "../lib/supabase";
import { color, ErrorText } from "../ui";

export type Section = "home" | "approvals" | "remittance" | "messages" | "concerns" | "equipment";

export const sectionLabel: Record<Section, string> = {
  home: "Home",
  approvals: "Approvals",
  remittance: "My remittance",
  messages: "Messages",
  concerns: "Concerns & feedback",
  equipment: "Equipment & supplies",
};

/** Three-bar button that opens the menu; a dot shows when something in the menu needs attention. */
export function MenuButton({ onPress, dot }: { onPress: () => void; dot: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Open menu" onPress={onPress} hitSlop={8} style={({ pressed }) => [s.burger, pressed && { opacity: 0.7 }]}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={s.bar} />
      ))}
      {dot && <View style={s.dot} />}
    </Pressable>
  );
}

type Counts = Partial<Record<Section, number>>;

/** Unread messages and concerns waiting for me, for the menu badges. Refetched whenever `refreshKey` changes or a message arrives. */
export function useMenuCounts(refreshKey: number): Counts {
  const [counts, setCounts] = useState<Counts>({});
  useEffect(() => {
    let active = true;
    const load = () =>
      void core()
        .rpc("my_attention")
        .single<{ unread_messages: number; concerns_to_review: number }>()
        .then(({ data }) => {
          if (active && data) setCounts({ messages: data.unread_messages, concerns: data.concerns_to_review });
        });
    load();
    const off = onNewMessage(load);
    return () => {
      active = false;
      off();
    };
  }, [refreshKey]);
  return counts;
}

/** People with several roles switch here, without signing out. Home starts over in the new role. */
function RoleSwitch({ roles, onRole }: { roles: MyRole[]; onRole: (id: string) => Promise<string | null> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(id: string) {
    setBusy(id);
    const err = await onRole(id);
    setError(err);
    setBusy(null);
  }

  return (
    <View style={s.roles} accessibilityRole="radiogroup">
      <Text style={[s.detail, { paddingHorizontal: 12 }]}>Working as</Text>
      {roles.map((r) => (
        <Pressable
          key={r.role_id}
          accessibilityRole="radio"
          accessibilityState={{ checked: r.is_chosen, disabled: busy !== null }}
          disabled={busy !== null || r.is_chosen}
          onPress={() => void pick(r.role_id)}
          style={({ pressed }) => [s.item, pressed && { backgroundColor: color.page }]}
        >
          <View style={[s.radio, r.is_chosen && s.radioOn]} />
          <Text style={[s.itemText, r.is_chosen && s.itemTextOn]}>{r.name}</Text>
          {busy === r.role_id && <ActivityIndicator color={color.brand} />}
        </Pressable>
      ))}
      {error && <ErrorText>{error}</ErrorText>}
    </View>
  );
}

/** Slide-in menu from the left: switches what Home shows, the role in use, and holds Sign out. */
export function Menu({
  open,
  onClose,
  current,
  sections,
  counts,
  onPick,
  name,
  detail,
  roles,
  onRole,
  onSignOut,
}: {
  open: boolean;
  onClose: () => void;
  current: Section;
  sections: Section[];
  counts: Counts;
  onPick: (s: Section) => void;
  name: string;
  detail: string;
  roles: MyRole[];
  onRole: (id: string) => Promise<string | null>;
  onSignOut: () => void;
}) {
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <SafeAreaView style={s.panel} edges={["top", "bottom", "left"]}>
          <View style={s.who}>
            <Text style={s.name}>{name}</Text>
            <Text style={s.detail}>{detail}</Text>
          </View>
          <ScrollView style={{ flex: 1 }}>
            {sections.map((sec) => {
              const on = sec === current;
              const n = counts[sec] ?? 0;
              return (
                <Pressable
                  key={sec}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => onPick(sec)}
                  style={({ pressed }) => [s.item, on && s.itemOn, pressed && !on && { backgroundColor: color.page }]}
                >
                  <Text style={[s.itemText, on && s.itemTextOn]}>{sectionLabel[sec]}</Text>
                  {n > 0 && (
                    <View style={s.badge}>
                      <Text style={s.badgeText}>{n}</Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
            {roles.length > 1 && <RoleSwitch roles={roles} onRole={onRole} />}
          </ScrollView>
          <Pressable accessibilityRole="button" onPress={onSignOut} style={({ pressed }) => [s.item, s.signOut, pressed && { backgroundColor: color.page }]}>
            <Text style={[s.itemText, { color: color.danger }]}>Sign out</Text>
          </Pressable>
        </SafeAreaView>
        {/* Tapping the dimmed area closes the menu. */}
        <Pressable accessibilityRole="button" accessibilityLabel="Close menu" style={{ flex: 1 }} onPress={onClose} />
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  burger: { width: 48, height: 48, borderRadius: 10, borderWidth: 1, borderColor: color.border, backgroundColor: color.white, alignItems: "center", justifyContent: "center", gap: 4 },
  bar: { width: 20, height: 2, borderRadius: 1, backgroundColor: color.text },
  dot: { position: "absolute", top: 8, right: 8, width: 9, height: 9, borderRadius: 5, backgroundColor: color.dangerSolid, borderWidth: 1.5, borderColor: color.white },
  backdrop: { flex: 1, flexDirection: "row", backgroundColor: "rgba(12, 18, 32, 0.45)" },
  panel: { width: "80%", maxWidth: 320, backgroundColor: color.white, paddingHorizontal: 12, paddingBottom: 12 },
  who: { paddingHorizontal: 12, paddingVertical: 20, marginBottom: 8, borderBottomWidth: 1, borderBottomColor: color.line },
  name: { fontSize: 18, fontWeight: "700", color: color.text },
  detail: { fontSize: 14, color: color.muted, marginTop: 2 },
  item: { minHeight: 48, borderRadius: 10, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8 },
  itemOn: { backgroundColor: color.brandSoft },
  itemText: { flex: 1, fontSize: 16, fontWeight: "500", color: color.text },
  itemTextOn: { color: color.brand, fontWeight: "700" },
  badge: { minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 7, backgroundColor: color.brand, alignItems: "center", justifyContent: "center" },
  badgeText: { color: color.white, fontSize: 13, fontWeight: "700" },
  roles: { marginTop: 8, paddingTop: 12, paddingHorizontal: 0, borderTopWidth: 1, borderTopColor: color.line },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: color.border },
  radioOn: { borderWidth: 6, borderColor: color.brand },
  signOut: { borderTopWidth: 1, borderTopColor: color.line, borderRadius: 0, marginTop: 8 },
});
