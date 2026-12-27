import WebSocket from "ws";

const url = process.argv[2] ?? "ws://127.0.0.1:3001/ws?matchId=demo&since=0";
const clients = [];
const results = [];

await new Promise((resolve, reject) => {
  let opened = 0;
  for (let index = 0; index < 50; index += 1) {
    const socket = new WebSocket(url);
    clients.push(socket);
    let deliveries = 0;
    socket.on("open", () => {
      opened += 1;
      if (opened === 50) {
        setTimeout(resolve, 300);
      }
    });
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString());
      if (message.type === "ball") deliveries += 1;
    });
    socket.on("close", () => results.push(deliveries));
    socket.on("error", reject);
  }
});

for (const socket of clients) socket.close();

await new Promise((resolve) => setTimeout(resolve, 100));
const counts = results.length === 50 ? results : new Array(50).fill(0);
console.log(JSON.stringify({
  clients: 50,
  closed: results.length,
  minimumDeliveries: Math.min(...counts)
}));
