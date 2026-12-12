/// <reference types="vite/client" />

interface ImportMetaEnv extends Readonly<Partial<Record<"VITE_PEER_HOST" | "VITE_PEER_PORT" | "VITE_PEER_PATH" | "VITE_PEER_SECURE", string>>> {}
