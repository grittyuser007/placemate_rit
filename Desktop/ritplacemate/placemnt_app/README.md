# Placemate MVP

A very basic prototype for a college placement platform with three roles:
- Student
- Placement Department (Admin)
- Company

## Tech Stack
- Frontend: React + Vite
- Backend: Node.js + Express
- Database: PostgreSQL (`pg`)

## Features Implemented
- Role-based login and JWT auth
- Student profile + auto resume generation template
- Job postings and one-click job applications
- Shortlists/results publishing and viewing
- Demo AI interview simulator (predefined question flow)
- Resume-job keyword match % and skill-gap analysis
- Demo chatbot with retrieval from stored placement info
- Mock assessments (MCQ + simple coding-type text response)
- Transparency views (results, stats, feedback)

## Quick Start
1. Create a PostgreSQL database.
2. Copy `backend/.env.example` to `backend/.env` and update values.
3. Install dependencies:
   ```bash
   npm install
   ```
4. Run migrations/seed:
   ```bash
   npm run seed
   ```
5. Start backend + frontend:
   ```bash
   npm run dev
   ```

## Demo Credentials (from seed)
- Admin: `admin@placemate.com` / `admin123`
- Student: `student@placemate.com` / `student123`
- Company: `company@placemate.com` / `company123`

## Notes
This is intentionally minimal for concept demonstration and not production hardened.
