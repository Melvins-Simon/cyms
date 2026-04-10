// client/js/socket.js
// Socket.io client singleton wrapper
// socket.io CDN must be loaded before this module

let _socket = null;

function getSocket() {
  if (!_socket) {
    _socket = io({
      withCredentials: true,
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 2000,
    });

    _socket.on("connect", () => {
      console.log("[socket] connected:", _socket.id);
    });

    _socket.on("disconnect", (reason) => {
      console.log("[socket] disconnected:", reason);
    });

    _socket.on("connect_error", (err) => {
      console.error("[socket] connection error:", err.message);
    });
  }
  return _socket;
}

export function on(event, handler) {
  getSocket().on(event, handler);
}

export function off(event, handler) {
  getSocket().off(event, handler);
}

export function emit(event, data) {
  getSocket().emit(event, data);
}

export function joinOrder(orderId) {
  getSocket().emit("joinOrder", { orderId });
}

export function disconnect() {
  if (_socket) {
    _socket.disconnect();
    _socket = null;
  }
}

export default getSocket;
