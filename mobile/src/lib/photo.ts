import * as ImagePicker from "expo-image-picker";
import { newId } from "./report";
import { core, supabase } from "./supabase";

const extension: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/**
 * Lets the person take or choose a photo and attaches it to their deduction.
 * `attached` is false without an error when they changed their mind.
 */
export async function attachPhoto(deductionId: string, from: "camera" | "library"): Promise<{ error: string | null; attached: boolean }> {
  const fail = (error: string) => ({ error, attached: false });
  if (from === "camera") {
    const { granted } = await ImagePicker.requestCameraPermissionsAsync();
    if (!granted) return fail("The app isn't allowed to use the camera. Turn it on in your phone's settings, or choose a photo instead.");
  }
  // Half quality is readable for a receipt and stays below the server's 5 MB limit.
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.5 };
  try {
    const picked = from === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    const asset = picked.canceled ? null : picked.assets[0];
    if (!asset) return { error: null, attached: false };
    const type = asset.mimeType ?? "image/jpeg";
    if (!extension[type]) return fail("Choose a JPG, PNG or WEBP photo.");
    const body = await (await fetch(asset.uri)).arrayBuffer();
    const path = `${deductionId}/${newId()}.${extension[type]}`;
    const up = await supabase.storage.from("deduction-photos").upload(path, body, { contentType: type });
    if (up.error) return fail(`The photo wasn't sent: ${up.error.message}`);
    const { error } = await core().rpc("attach_deduction_photo", { p_deduction_id: deductionId, p_path: path });
    return error ? fail(error.message) : { error: null, attached: true };
  } catch {
    return fail("The photo wasn't sent. Check your connection and try again.");
  }
}
