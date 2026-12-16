import { useState, type ReactNode } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";

/** Same palette as the desktop app (desktop/src/index.css), all AA on white. */
export const color = {
  brand: "#1e3a6e",
  brandDark: "#172e58",
  brandSoft: "#f0f4fa",
  success: "#047857",
  danger: "#b91c1c",
  warn: "#92400e",
  warnSoft: "#fffbeb",
  dangerSolid: "#dc2626",
  text: "#1c1917",
  muted: "#57534e",
  border: "#d6d3d1",
  line: "#e7e5e4",
  page: "#fafaf9",
  white: "#ffffff",
};

type Variant = "primary" | "secondary" | "success" | "danger";

export function Button({
  label,
  onPress,
  variant = "secondary",
  busy,
  disabled,
}: {
  label: string;
  onPress: () => void;
  variant?: Variant;
  busy?: boolean;
  disabled?: boolean;
}) {
  const solid = variant !== "secondary";
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        solid ? { backgroundColor: { primary: color.brand, success: color.success, danger: color.dangerSolid }[variant] } : s.secondary,
        (pressed || off) && { opacity: off ? 0.6 : 0.85 },
      ]}
    >
      {busy && <ActivityIndicator color={solid ? color.white : color.muted} />}
      <Text style={[s.buttonText, { color: solid ? color.white : color.text }]}>{label}</Text>
    </Pressable>
  );
}

/** A labelled text box. With `secureTextEntry` it gets an eye that turns showing the password on and off. */
export function Field({ label, secureTextEntry, ...props }: TextInputProps & { label: string }) {
  const [shown, setShown] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <View style={{ justifyContent: "center" }}>
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={color.muted}
          style={[s.input, secureTextEntry && { paddingRight: 52 }]}
          secureTextEntry={secureTextEntry && !shown}
          {...(secureTextEntry && { autoCapitalize: "none", autoCorrect: false })}
          {...props}
        />
        {secureTextEntry && (
          <Pressable accessibilityRole="button" accessibilityLabel={`${shown ? "Hide" : "Show"} ${label.toLowerCase()}`} onPress={() => setShown(!shown)} style={s.eye}>
            {/* Open eye = the password can be read, crossed out = hidden. */}
            <Image source={shown ? require("../assets/eye.png") : require("../assets/eye-off.png")} style={s.eyeIcon} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={s.card}>
      <Text style={s.cardTitle} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

export const ErrorText = ({ children }: { children: ReactNode }) => (
  <Text accessibilityRole="alert" style={s.error}>
    {children}
  </Text>
);

const s = StyleSheet.create({
  button: {
    minHeight: 48,
    borderRadius: 10,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  secondary: { backgroundColor: color.white, borderWidth: 1, borderColor: color.border },
  buttonText: { fontSize: 16, fontWeight: "600" },
  label: { fontSize: 14, fontWeight: "600", color: color.text },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: color.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 16,
    color: color.text,
    backgroundColor: color.white,
  },
  eye: { position: "absolute", right: 0, width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  eyeIcon: { width: 22, height: 22, tintColor: color.muted },
  card: { backgroundColor: color.white, borderRadius: 14, borderWidth: 1, borderColor: color.line, padding: 16, gap: 12 },
  cardTitle: { fontSize: 16, fontWeight: "700", color: color.text },
  error: { color: color.danger, fontSize: 14, backgroundColor: "#fef2f2", padding: 10, borderRadius: 8 },
});
