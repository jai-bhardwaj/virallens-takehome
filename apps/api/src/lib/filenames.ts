/** Longest stored file name, extension included. */
export const MAX_FILENAME_CHARS = 120;

/**
 * Makes an uploaded file's name safe to store and show. Files are never written
 * to disk under this name, but it is shown in the UI, sent to the model inside a
 * <source> attribute and used to match new versions, so it must not carry path
 * parts, control or direction-override characters, or unbounded length.
 *
 * - keeps only the last path segment (both / and \ count as separators);
 * - normalises to NFC, removes control characters and Unicode bidi overrides;
 * - replaces characters that are reserved in file names on common systems (<>:"|?*);
 * - collapses whitespace and trims dots and spaces from the ends (no "..", no hidden ".x");
 * - caps the length at MAX_FILENAME_CHARS, keeping the extension.
 */
export function sanitizeFilename(raw: string): string {
  const lastSegment = raw.split(/[/\\]/).pop() ?? "";
  let name = lastSegment
    .normalize("NFC")
    // C0/C1 controls, zero-width and bidi formatting characters.
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, "")
    .replace(/[<>:"|?*]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
  let base = ext ? name.slice(0, dot) : name;
  base = base.replace(/[\s.]+$/g, "");
  if (!base) base = "untitled";
  // Cut by code points so a multi-byte character is never split in half.
  const room = MAX_FILENAME_CHARS - ext.length;
  if ([...base].length > room) base = [...base].slice(0, room).join("").trimEnd();
  name = `${base}${ext}`;
  return name;
}
