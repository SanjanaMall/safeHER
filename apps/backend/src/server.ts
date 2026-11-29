import app from "./app";
import { config } from "./config";
import { connectDB } from "./db/connection";

async function startServer() {
  // Connect to MongoDB (with fallback in-memory handling if offline)
  await connectDB();

  app.listen(config.port, () => {
    console.log(
      `🚀 SafeHer backend running on http://localhost:${config.port}`
    );
  });
}

startServer();
