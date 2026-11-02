/** Authorization key for the Tridium Niagara module. Matches the module row and the URL segment. */
export const WIRE_SHEETS_MODULE_KEY = "wire-sheets";

/** On screen the module is named for the platform it reviews; the key names what it reads. */
export const WIRE_SHEETS_MODULE_NAME = "Tridium Niagara";

/**
 * The module's URL. Here and not in a "use client" file: a plain value a server
 * component imports from a client file arrives as a stub function, and every
 * link built from it breaks (it did, 2026-11-02).
 */
export const WIRE_SHEETS_PATH = "/wire-sheets";

export const WIRE_SHEETS_BLURB = "Check Niagara wire sheets against the sequence of operations, by project.";

/** 25 MB. The migration's CHECK holds the same number (ws_documents_size_check). */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
