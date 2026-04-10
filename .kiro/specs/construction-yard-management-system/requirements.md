# Requirements Document

## Introduction

The Construction Yard Management System (CYMS) is a web-based platform for Octabell Sourcing Limited that connects Contractors (buyers), Quarry Owners (suppliers), and Drivers (transporters) for the real-time ordering, dispatch, and delivery of construction materials (sand, ballast, hardcore). The platform operates on an Uber-like dispatch model with an integrated M-Pesa escrow payment system, live GPS tracking, and role-based dashboards for all participants.

## Glossary

- **CYMS**: Construction Yard Management System — the platform described in this document.
- **Contractor**: A registered user who places orders for construction materials and confirms delivery.
- **Quarry_Owner**: A registered user who manages material inventory, sets pricing, and receives order notifications.
- **Driver**: A registered user who accepts delivery jobs, transports materials, and updates transit status.
- **Admin**: An Octabell Sourcing Limited staff member who manages the escrow ledger, resolves disputes, and views analytics.
- **Order**: A request by a Contractor for a specific material, quantity, and delivery location.
- **Escrow**: A payment holding mechanism where funds are collected from the Contractor and held until delivery is confirmed.
- **STK_Push**: Safaricom Daraja API M-Pesa Lipa Na M-Pesa Online (C2B) payment initiation sent to a user's phone.
- **B2C_Disbursement**: Safaricom Daraja API Business-to-Customer payment used to release funds to Quarry Owners and Drivers.
- **Dispatch_Engine**: The backend subsystem responsible for matching Orders to the nearest Quarry and broadcasting jobs to available Drivers.
- **Tracker**: The real-time GPS tracking subsystem that captures and broadcasts Driver location during transit.
- **JWT**: JSON Web Token used for stateless authentication and authorization.
- **RBAC**: Role-Based Access Control — the mechanism that restricts system access based on user role.
- **PostGIS**: PostgreSQL extension for geospatial queries used in proximity matching.
- **WebSocket_Server**: The Socket.io-based server component that manages real-time bidirectional communication.
- **Material**: A construction commodity (sand, ballast, or hardcore) listed by a Quarry_Owner with a price and available quantity.
- **Vehicle**: A truck registered to a Driver with a defined capacity in tons.
- **Commission**: Octabell's platform fee deducted from the Order total before disbursing funds to the Quarry_Owner and Driver.
- **OTP_Service**: The backend subsystem responsible for generating OTPs, sending verification emails via Nodemailer and Zoho Mail SMTP, and validating submitted OTP values.
- **OTP**: One-Time Password — a 6-digit numeric code generated for email verification that expires 10 minutes after creation.

---

## Requirements

### Requirement 1: User Registration and Authentication

**User Story:** As a user (Contractor, Quarry_Owner, Driver, or Admin), I want to register and log in securely, so that I can access role-appropriate features of CYMS.

#### Acceptance Criteria

1. THE CYMS SHALL provide a registration form that collects name, email address, phone number, password, role, and optional GPS coordinates.
2. WHEN a user submits a registration form, THE CYMS SHALL hash the password using bcrypt before storing it in the database.
3. WHEN a user submits valid login credentials, THE CYMS SHALL issue a signed JWT containing the user's id and role.
4. WHEN a user submits invalid login credentials, THE CYMS SHALL return an error response with HTTP status 401 and a descriptive message.
5. THE CYMS SHALL store the JWT in an HttpOnly cookie on the client to prevent JavaScript access.
6. WHEN a protected API endpoint receives a request without a valid JWT, THE CYMS SHALL reject the request with HTTP status 401.
7. WHEN a protected API endpoint receives a request with a JWT belonging to an unauthorized role, THE CYMS SHALL reject the request with HTTP status 403.
8. IF a registration form is submitted with a phone number already in the database, THEN THE CYMS SHALL return an error response indicating the phone number is already registered.
9. THE CYMS SHALL validate all registration and login inputs server-side before processing.

---

### Requirement 2: Role-Based Dashboards

**User Story:** As a user, I want a dashboard tailored to my role, so that I can see only the features and data relevant to my responsibilities.

#### Acceptance Criteria

1. WHEN a Contractor logs in, THE CYMS SHALL display the Contractor dashboard showing active orders, order history, and a button to place a new order.
2. WHEN a Quarry_Owner logs in, THE CYMS SHALL display the Quarry_Owner dashboard showing current inventory, pricing controls, and incoming order notifications.
3. WHEN a Driver logs in, THE CYMS SHALL display the Driver dashboard showing availability toggle, active job details, and navigation controls.
4. WHEN an Admin logs in, THE CYMS SHALL display the Admin dashboard showing the escrow ledger, all orders, user management, and analytics.
5. THE CYMS SHALL redirect any user who attempts to access a dashboard not matching their role to their correct dashboard.

---

### Requirement 3: Material and Inventory Management

**User Story:** As a Quarry_Owner, I want to manage my material listings and inventory, so that Contractors can see accurate availability and pricing.

#### Acceptance Criteria

1. THE CYMS SHALL allow a Quarry_Owner to create a Material listing with a name (sand, ballast, or hardcore), price per ton, and available quantity in tons.
2. WHEN a Quarry_Owner updates the price per ton of a Material, THE CYMS SHALL persist the new price and reflect it immediately on the Contractor's order form.
3. WHEN a Quarry_Owner updates the available quantity of a Material, THE CYMS SHALL persist the new quantity and use it in subsequent availability checks.
4. WHEN an Order is confirmed and a Driver is assigned, THE CYMS SHALL deduct the ordered quantity from the corresponding Material's available quantity.
5. IF a Contractor attempts to order a quantity greater than the Material's available quantity, THEN THE CYMS SHALL reject the order and return a descriptive error.
6. THE CYMS SHALL allow a Quarry_Owner to deactivate a Material listing, making it unavailable for new orders.

---

### Requirement 4: Order Placement

**User Story:** As a Contractor, I want to place an order for construction materials with a delivery location, so that materials are dispatched to my site.

#### Acceptance Criteria

1. WHEN a Contractor submits an order with a material type, quantity, and delivery GPS coordinates, THE CYMS SHALL create an Order record with status "Pending".
2. THE CYMS SHALL calculate the total cost of an Order as the product of the ordered quantity and the Material's current price per ton.
3. WHEN an Order is created, THE CYMS SHALL trigger the Dispatch_Engine to find the nearest Quarry with sufficient inventory using geospatial proximity calculation.
4. IF no Quarry with sufficient inventory exists within the search radius, THEN THE CYMS SHALL notify the Contractor and set the Order status to "Pending" until a match is found.
5. THE CYMS SHALL present the Contractor with the matched Quarry details and total cost before payment is initiated.
6. WHEN a Contractor confirms the order summary, THE CYMS SHALL initiate the M-Pesa STK_Push payment flow.

---

### Requirement 5: Dispatch Engine and Driver Matching

**User Story:** As a Contractor, I want the system to automatically find and assign a nearby available Driver, so that my order is dispatched without manual coordination.

#### Acceptance Criteria

1. WHEN an Order is matched to a Quarry, THE CYMS SHALL use the Dispatch_Engine to broadcast the job via WebSocket_Server to all available Drivers within a configurable radius of the matched Quarry.
2. WHEN a Driver accepts a broadcasted job, THE CYMS SHALL assign that Driver to the Order and update the Order status to "Driver_Assigned".
3. WHEN a Driver accepts a job, THE CYMS SHALL notify all other Drivers who received the same broadcast that the job has been claimed.
4. WHILE a Driver has an active job, THE CYMS SHALL set that Driver's availability to unavailable, preventing the Driver from receiving new job broadcasts.
5. IF no Driver accepts the job within a configurable timeout period, THEN THE CYMS SHALL re-broadcast the job to the same radius and notify the Contractor of the delay.
6. THE CYMS SHALL allow a Driver to toggle availability status between available and unavailable from the Driver dashboard.

---

### Requirement 6: Payment and Escrow (M-Pesa Daraja Integration)

**User Story:** As a Contractor, I want to pay for my order via M-Pesa, so that funds are held securely until delivery is confirmed.

#### Acceptance Criteria

1. WHEN a Contractor confirms an order, THE CYMS SHALL trigger an STK_Push to the Contractor's registered phone number for the Order's total cost.
2. WHEN the M-Pesa STK_Push payment is completed successfully, THE CYMS SHALL create a Payment record with type "Escrow_Deposit", status "Completed", and the M-Pesa receipt number.
3. WHEN the M-Pesa STK_Push payment fails or times out, THE CYMS SHALL update the Order status to "Pending" and notify the Contractor to retry payment.
4. WHEN a Contractor clicks "Confirm Delivery", THE CYMS SHALL calculate Octabell's commission from the Order total.
5. WHEN a Contractor clicks "Confirm Delivery", THE CYMS SHALL trigger a B2C_Disbursement to the Quarry_Owner's registered phone number for the Quarry_Owner's share.
6. WHEN a Contractor clicks "Confirm Delivery", THE CYMS SHALL trigger a B2C_Disbursement to the Driver's registered phone number for the Driver's share.
7. WHEN both B2C_Disbursements complete successfully, THE CYMS SHALL create Payment records with type "Escrow_Release" for each disbursement and update the Order status to "Delivered".
8. IF a B2C_Disbursement fails, THEN THE CYMS SHALL log the failure, retain the funds in escrow, and alert the Admin for manual resolution.
9. THE CYMS SHALL record the M-Pesa receipt number for every Payment transaction.

---

### Requirement 7: Real-Time GPS Tracking

**User Story:** As a Contractor, I want to see the Driver's live location on a map during transit, so that I can monitor the delivery progress.

#### Acceptance Criteria

1. WHEN an Order status changes to "In_Transit", THE CYMS SHALL begin displaying a live vehicle marker on the Contractor's map.
2. WHILE an Order is in "In_Transit" status, THE Driver client SHALL capture GPS coordinates using the browser's navigator.geolocation API at a regular interval and emit them to the WebSocket_Server.
3. WHILE an Order is in "In_Transit" status, THE CYMS SHALL relay the Driver's GPS coordinates to the subscribing Contractor's dashboard via the WebSocket_Server.
4. WHEN new GPS coordinates are received, THE Contractor dashboard SHALL animate the vehicle marker to the new position on the map.
5. WHEN a Driver marks a delivery as complete, THE CYMS SHALL update the Order status to "Delivered" and stop the GPS tracking feed.
6. THE CYMS SHALL display the delivery destination marker on the Contractor's map alongside the live vehicle marker.
7. IF the Driver's browser does not support navigator.geolocation, THEN THE CYMS SHALL display a warning to the Driver and log the tracking unavailability.

---

### Requirement 8: Map Integration

**User Story:** As a user, I want to interact with a map to set delivery locations and view quarry/driver positions, so that spatial context is clear.

#### Acceptance Criteria

1. THE CYMS SHALL integrate Mapbox GL JS or Google Maps JavaScript API for all map rendering.
2. WHEN a Contractor places an order, THE CYMS SHALL allow the Contractor to select the delivery location by clicking on the map or entering an address.
3. THE CYMS SHALL display Quarry locations as markers on the map visible to Contractors during order placement.
4. THE CYMS SHALL display the assigned Driver's real-time position as an animated vehicle marker on the Contractor's active order map.
5. THE CYMS SHALL display the delivery destination marker on the Driver's navigation map.

---

### Requirement 9: Dispute Management

**User Story:** As an Admin, I want to manage disputed orders, so that payment conflicts between Contractors, Quarry Owners, and Drivers are resolved fairly.

#### Acceptance Criteria

1. WHEN a Contractor raises a dispute on a delivered order, THE CYMS SHALL update the Order status to "Disputed" and notify the Admin.
2. WHILE an Order is in "Disputed" status, THE CYMS SHALL hold all escrowed funds and prevent automatic disbursement.
3. WHEN an Admin resolves a dispute, THE CYMS SHALL allow the Admin to trigger manual B2C_Disbursements to the appropriate parties.
4. THE CYMS SHALL log all dispute events with timestamps and the Admin user id who resolved them.

---

### Requirement 10: Admin Analytics and Ledger

**User Story:** As an Admin, I want to view platform analytics and the escrow ledger, so that I can monitor business performance and financial integrity.

#### Acceptance Criteria

1. THE CYMS SHALL display a summary of total orders, total revenue, total commission earned, and active users on the Admin dashboard.
2. THE CYMS SHALL display a paginated ledger of all Payment records including order id, amount, type, status, and M-Pesa receipt number.
3. THE CYMS SHALL display a list of all registered users with their role, name, phone number, and active status.
4. WHEN an Admin deactivates a user account, THE CYMS SHALL prevent that user from logging in until the account is reactivated.

---

### Requirement 11: Vehicle Management

**User Story:** As a Driver, I want to register and manage my vehicle, so that the system knows my transport capacity when assigning jobs.

#### Acceptance Criteria

1. THE CYMS SHALL allow a Driver to register a Vehicle with a registration number, vehicle type, and capacity in tons.
2. WHEN the Dispatch_Engine broadcasts a job, THE CYMS SHALL only broadcast to Drivers whose Vehicle capacity is greater than or equal to the ordered quantity.
3. THE CYMS SHALL allow a Driver to update their Vehicle's registration number, type, and capacity.
4. IF a Driver does not have a registered Vehicle, THEN THE CYMS SHALL prevent the Driver from toggling availability to available.

---

### Requirement 12: Notifications

**User Story:** As a user, I want to receive real-time in-app notifications for events relevant to my role, so that I can act promptly.

#### Acceptance Criteria

1. WHEN an Order is matched to a Quarry, THE CYMS SHALL send a real-time WebSocket notification to the Quarry_Owner.
2. WHEN a Driver is assigned to an Order, THE CYMS SHALL send a real-time WebSocket notification to the Contractor.
3. WHEN an Order status changes, THE CYMS SHALL send a real-time WebSocket notification to the Contractor associated with that Order.
4. WHEN a dispute is raised, THE CYMS SHALL send a real-time WebSocket notification to the Admin.
5. THE CYMS SHALL display unread notification count as a badge on the dashboard navigation.

---

### Requirement 13: UI/UX and Responsiveness

**User Story:** As a user, I want a modern, responsive interface, so that I can use CYMS comfortably on any device.

#### Acceptance Criteria

1. THE CYMS SHALL implement all frontend using Vanilla HTML5, CSS3, and ES6+ JavaScript without frontend frameworks.
2. THE CYMS SHALL use CSS variables for all theme colors, spacing, and typography to enable consistent theming.
3. THE CYMS SHALL implement gradient text for all primary headings and branding elements.
4. THE CYMS SHALL apply glassmorphism or deep mesh gradient backgrounds to dashboard containers and login screens.
5. THE CYMS SHALL implement smooth CSS transitions and hover effects on all interactive elements including buttons, cards, and modals.
6. THE CYMS SHALL be fully responsive across mobile, tablet, and desktop viewports using CSS Flexbox and Grid.

---

### Requirement 14: API Input Validation and Security

**User Story:** As a system operator, I want all API inputs to be strictly validated, so that the system is protected from malformed or malicious data.

#### Acceptance Criteria

1. THE CYMS SHALL validate all incoming API request bodies against defined schemas before processing.
2. WHEN an API request contains invalid or missing required fields, THE CYMS SHALL return HTTP status 400 with a descriptive validation error message.
3. THE CYMS SHALL sanitize all string inputs to prevent SQL injection and XSS attacks.
4. THE CYMS SHALL enforce HTTPS for all client-server communication in production.
5. THE CYMS SHALL rate-limit authentication endpoints to a maximum of 10 requests per minute per IP address.

---

### Requirement 15: Email OTP Verification

**User Story:** As a new user, I want to verify my email address via a One-Time Password sent to my inbox, so that my account is confirmed as belonging to a valid email address before it is activated.

#### Acceptance Criteria

1. WHEN a user submits a valid registration form, THE CYMS SHALL generate a cryptographically random 6-digit OTP and store it alongside the user's record with a creation timestamp.
2. WHEN an OTP is generated, THE OTP_Service SHALL send a branded HTML email to the user's registered email address using Nodemailer configured with Zoho Mail SMTP credentials.
3. THE OTP_Service SHALL use an HTML email template that includes the Octabell Sourcing Limited logo, brand colors, the OTP displayed prominently, and a plain-text expiry notice.
4. WHILE a user's email address is unverified, THE CYMS SHALL set the user's account status to "Pending" and deny access to all authenticated endpoints.
5. WHEN a user submits a correct OTP within 10 minutes of its generation, THE CYMS SHALL mark the user's email as verified and set the account status to "Active".
6. IF a user submits an OTP that does not match the stored value, THEN THE CYMS SHALL return HTTP status 400 with a descriptive error message and leave the account status unchanged.
7. IF a user submits an OTP more than 10 minutes after its generation, THEN THE CYMS SHALL return HTTP status 400 with an error message indicating the OTP has expired.
8. WHEN a user requests a new OTP, THE CYMS SHALL invalidate any previously issued OTP for that user, generate a new OTP, and send a new verification email via the OTP_Service.
9. THE CYMS SHALL rate-limit OTP resend requests to a maximum of 5 requests per hour per email address.
10. IF a registration form is submitted with an email address already associated with a verified account, THEN THE CYMS SHALL return an error response indicating the email address is already registered.
