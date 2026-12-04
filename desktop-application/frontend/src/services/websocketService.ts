import { datasourceSocketUrl } from "@/api/apiUrl";

interface SourceStatus {
  id: string;
  status: string;
  error_message: string | null;
}

type SocketMessage = (
  | { type: "status_update"; data: SourceStatus[] }
  | { type: "sql_retry"; attempt: number; max: number; error: string }
  | { type: "chat_status"; status: string }
) & { session_id?: string };

class WebSocketService {
  private socket: WebSocket | null = null;
  private listeners: Set<(data: SocketMessage) => void> = new Set();
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private username: string = "default";
  private isConnecting: boolean = false;

  public connect(username: string = "default") {
    if (username !== this.username) this.disconnect();
    this.username = username;
    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    if (this.isConnecting) return;
    this.isConnecting = true;

    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    try {
      this.socket = new WebSocket(datasourceSocketUrl(username));

      this.socket.onopen = () => {
        this.isConnecting = false;
      };

      this.socket.onmessage = (event) => {
        try {
          const data: SocketMessage = JSON.parse(event.data);
          if (import.meta.env.DEV) {
            console.debug("[WebSocketEvent]", data.type || "unknown_event", data);
          }
          this.listeners.forEach((listener) => {
            try {
              listener(data);
            } catch (err) {
              console.error("[WebSocket] Error in listener execution", err);
            }
          });
        } catch (err) {
          console.error("[WebSocket] Error parsing message data", err);
        }
      };

      this.socket.onclose = () => {
        this.isConnecting = false;
        this.socket = null;
        this.scheduleReconnect();
      };

      this.socket.onerror = (error) => {
        this.isConnecting = false;
        console.error("[WebSocket] Connection error", error);
      };
    } catch (err) {
      this.isConnecting = false;
      console.error("[WebSocket] Connect failed", err);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout) return;
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect(this.username);
    }, 3000);
  }

  public addListener(listener: (data: SocketMessage) => void) {
    this.listeners.add(listener);
    return () => this.removeListener(listener);
  }

  public removeListener(listener: (data: SocketMessage) => void) {
    this.listeners.delete(listener);
  }

  public disconnect() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.onmessage = null;
      this.socket.onopen = null;
      this.socket.onerror = null;
      this.socket.close();
      this.socket = null;
    }
    this.isConnecting = false;
  }
}

export const websocketService = new WebSocketService();
