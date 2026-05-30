const express = require("express");
const cors = require("cors");
const routes = require("./routes");
const { errorHandler } = require("./middleware");

const app = express();

app.use(cors());
app.use(express.json({ limit: "25mb" }));

app.use(routes);

app.use(errorHandler);

module.exports = { app };
