const { Router } = require("express");

const authRoutes = require("./auth.routes");
const publicRoutes = require("./public.routes");
const studentRoutes = require("./student.routes");
const interviewRoutes = require("./interview.routes");
const chatbotRoutes = require("./chatbot.routes");
const assessmentRoutes = require("./assessment.routes");
const companyRoutes = require("./company.routes");
const placementRoutes = require("./placement.routes");
const adminRoutes = require("./admin.routes");

const router = Router();

router.use(authRoutes);
router.use(publicRoutes);
router.use(studentRoutes);
router.use(interviewRoutes);
router.use(chatbotRoutes);
router.use(assessmentRoutes);
router.use(companyRoutes);
router.use(placementRoutes);
router.use(adminRoutes);

module.exports = router;
