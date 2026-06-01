const { Router } = require("express");

const authRoutes = require("./auth.routes");
const publicRoutes = require("./public.routes");
const studentRoutes = require("./student.routes");
const chatbotRoutes = require("./chatbot.routes");
const companyRoutes = require("./company.routes");
const placementRoutes = require("./placement.routes");
const adminRoutes = require("./admin.routes");
const settingsRoutes = require("./settings.routes");
const adminExtras = require("./admin.extras.routes");
const studentExtras = require("./student.extras.routes");

const router = Router();

router.use(authRoutes);
router.use(publicRoutes);
router.use(studentRoutes);
router.use(studentExtras);
router.use(chatbotRoutes);
router.use(companyRoutes);
router.use(placementRoutes);
router.use(adminRoutes);
router.use(adminExtras);
router.use(settingsRoutes);

module.exports = router;
