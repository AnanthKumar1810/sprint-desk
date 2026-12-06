import EmbeddedPostgres from "embedded-postgres";
const database = new EmbeddedPostgres({
  databaseDir: ".local-db",
  user: "meal",
  password: "meal_local_only",
  port: 55432,
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  postgresFlags: ["-c", "unix_socket_directories="],
});
await database.initialise();
await database.start();
try {
  await database.createDatabase("sprint_desk");
} catch (error) {
  if ((error as { code?: string }).code !== "42P04") throw error;
}
console.log("PostgreSQL ready on 127.0.0.1:55432. Keep this terminal open.");
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await database.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await new Promise(() => {});
