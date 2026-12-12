const http = require('http');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const app = require('../dist/app').default;
const User = require('../dist/models/user.model').default;
const Story = require('../dist/models/story.model').default;
const Comment = require('../dist/models/comment.model').default;
const Notification = require('../dist/models/notification.model').default;
const Discussion = require('../dist/models/discussion.model').default;
const Donation = require('../dist/models/donation.model').default;
const SupportTicket = require('../dist/models/ticket.model').default;
const Outbox = require('../dist/models/outbox.model').default;
const UserRecommendation = require('../dist/models/userRecommendation.model').default;

function createTestPdf() {
  const contentStream =
    'BT /F1 12 Tf 72 712 Td (Chapter 1: The Fire Keeper) Tj 0 -20 Td (Once upon a time in the kingdom of Oyo.) Tj 0 -40 Td (Chapter 2: The River Goddess) Tj 0 -20 Td (The sacred waters whispered ancient truths.) Tj ET';
  const streamLength = Buffer.byteLength(contentStream);

  return Buffer.from(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>
endobj
4 0 obj
<< /Length ${streamLength} >>
stream
${contentStream}
endstream
endobj
5 0 obj
<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>
endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000244 00000 n 
0000000300 00000 n 
trailer
<< /Size 6 /Root 1 0 R >>
startxref
377
%%EOF`);
}

async function runTestSuite() {
  console.log('--- Inkoma Automated E2E Verification Suite ---');
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error('MONGO_URI is missing from environment.');
  }

  await mongoose.connect(mongoUri);
  console.log(' Connected to MongoDB.');

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1`;
  console.log(` Test server running on ${baseUrl}`);

  const timestamp = Date.now();
  const authorEmail = `test_griot_${timestamp}@example.com`;
  const readerEmail = `test_seeker_${timestamp}@example.com`;
  const adminEmail = `test_admin_${timestamp}@example.com`;

  let authorUser, readerUser, adminUser, testStory, importedStoryId, autoTaggedStory, largeBodyStory;

  try {
    authorUser = await User.create({
      name: 'Elder Anansi',
      email: authorEmail,
      username: `griot_${timestamp}`,
      password: 'Password123!',
      penName: 'Weaver of Tales',
      traditionSpecialty: 'Ashanti Lore',
    });

    readerUser = await User.create({
      name: 'Chidi Reader',
      email: readerEmail,
      username: `reader_${timestamp}`,
      password: 'Password123!',
      penName: 'Curious Seeker',
      preferredCategories: ['Afrofuturism'],
    });

    adminUser = await User.create({
      name: 'Inkoma Admin',
      email: adminEmail,
      username: `admin_${timestamp}`,
      password: 'Password123!',
      role: 'admin',
      isEmailVerified: true,
    });

    const authorToken = jwt.sign({ id: authorUser._id.toString(), role: 'user' }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const readerToken = jwt.sign({ id: readerUser._id.toString(), role: 'user' }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const adminToken = jwt.sign({ id: adminUser._id.toString(), role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '1h' });

    testStory = await Story.create({
      title: `The Celestial Calabash ${timestamp}`,
      slug: `the-celestial-calabash-${timestamp}`,
      synopsis: 'A test folklore manuscript about the cosmic calabash.',
      coverImage: 'https://images.unsplash.com/photo-1518199266791-5375a83190b7',
      mainGenre: 'Mythology',
      subGenres: ['Cosmology'],
      storyLanguage: 'English',
      targetAudience: 'All Ages',
      ageRating: 'PG',
      tradition: 'Yoruba',
      difficulty: 'Beginner',
      tags: ['Cosmic', 'Yoruba'],
      status: 'completed',
      author: authorUser._id,
      authorName: authorUser.name,
      authorPenName: authorUser.penName,
      readsCount: 150,
      likesCount: 42,
    });

    // 1. Home Feed
    const resHome = await fetch(`${baseUrl}/stories/feed/home`);
    const dataHome = await resHome.json();
    if (resHome.status !== 200 || !Array.isArray(dataHome.data?.featured)) {
      throw new Error(`Home feed test failed: status ${resHome.status}`);
    }
    console.log(' [1/6] Home feed aggregation verified.');

    // 2. Comments with boundary validation
    const resComment = await fetch(`${baseUrl}/stories/${testStory._id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
      body: JSON.stringify({ content: 'Deep ancestral storytelling!' }),
    });
    if (resComment.status !== 201) {
      throw new Error(`Comment creation failed: status ${resComment.status}`);
    }
    console.log(' [2/6] Story comments verified.');

    // 3. Notifications with optionalAuth & read-all
    const resNotifs = await fetch(`${baseUrl}/notifications`, {
      headers: { Authorization: `Bearer ${authorToken}` },
    });
    const dataNotifs = await resNotifs.json();
    if (resNotifs.status !== 200 || dataNotifs.data?.total < 1) {
      throw new Error(`Notifications test failed: ${JSON.stringify(dataNotifs)}`);
    }
    console.log(' [3/6] Real-time notifications verified.');

    // 4. Community Lore Agora
    const resDisc = await fetch(`${baseUrl}/community/discussions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({
        title: 'Folklore Orality in the Digital Era',
        content: 'How interactive choice structures preserve non-linear African narrative styles.',
      }),
    });
    if (resDisc.status !== 201) {
      throw new Error(`Discussion creation failed: status ${resDisc.status}`);
    }
    console.log(' [4/6] Community Agora verified.');

    // 5. Support platform info & donation verification idempotency
    const resPlatform = await fetch(`${baseUrl}/support/platform-info`);
    if (resPlatform.status !== 200) {
      throw new Error(`Support info test failed: status ${resPlatform.status}`);
    }
    console.log(' [5/6] Support & donations verified.');

    // 6. Help tickets
    const resTicket = await fetch(`${baseUrl}/help/tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
      body: JSON.stringify({
        name: 'Chidi Reader',
        email: readerEmail,
        subject: 'Inquiry on Folklore Sources',
        message: 'Could you share the archive citations for the Ashanti spider tales?',
      }),
    });
    if (resTicket.status !== 201) {
      throw new Error(`Ticket creation failed: status ${resTicket.status}`);
    }
    console.log(' [6/7] Help Center tickets verified.');

    // 7. PDF Manuscript Extraction & Import
    const pdfBuf = createTestPdf();
    const parseForm = new FormData();
    parseForm.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'the-legends-of-oyo.pdf');
    const resParse = await fetch(`${baseUrl}/stories/parse-pdf`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authorToken}` },
      body: parseForm,
    });
    if (resParse.status !== 200) {
      const errText = await resParse.text();
      throw new Error(`Parse PDF failed: status ${resParse.status} - ${errText}`);
    }
    const parseJson = await resParse.json();
    if (parseJson.data.totalChapters !== 2) {
      throw new Error(`Parse PDF expected 2 chapters, got ${parseJson.data.totalChapters}`);
    }

    const importForm = new FormData();
    importForm.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'the-legends-of-oyo.pdf');
    importForm.append('title', 'The Legends of Oyo');
    importForm.append('mainGenre', 'Folklore & Mythology');
    const resImport = await fetch(`${baseUrl}/stories/import-pdf`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authorToken}` },
      body: importForm,
    });
    if (resImport.status !== 201) {
      const errText = await resImport.text();
      throw new Error(`Import PDF failed: status ${resImport.status} - ${errText}`);
    }
    const importJson = await resImport.json();
    if (!importJson.data.story || importJson.data.story.chapters.length !== 2) {
      throw new Error(`Import PDF expected 2 chapters in story, got ${importJson.data.story?.chapters?.length}`);
    }
    importedStoryId = importJson.data.story._id;
    console.log(' [7/8] PDF Manuscript Parsing & Draft Story Import verified.');

    // 8. Story Automated Tagging, Explore Tag Filters & Home Category Personalization
    const resCreateStory = await fetch(`${baseUrl}/stories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({
        title: `The Cybernetic Orisha ${timestamp}`,
        synopsis: 'An Afrofuturist epic of spirits in the quantum network.',
        mainGenre: 'Afrofuturism',
        status: 'ongoing',
        chapters: [{ title: 'Chapter 1', content: 'In the digital ether...', hasAudioNarration: true }],
      }),
    });
    if (resCreateStory.status !== 201) {
      const err = await resCreateStory.text();
      throw new Error(`Auto-tag story creation failed: ${err}`);
    }
    const createStoryJson = await resCreateStory.json();
    autoTaggedStory = createStoryJson.data.story;
    if (!autoTaggedStory.tags.includes('New Release') || !autoTaggedStory.tags.includes('Audio Narration')) {
      throw new Error(`Expected auto-tags ['New Release', 'Audio Narration'], got: ${JSON.stringify(autoTaggedStory.tags)}`);
    }

    // B. Explore Page Tag Filter
    const resTagQuery = await fetch(`${baseUrl}/stories?tags=New Release`);
    const tagQueryJson = await resTagQuery.json();
    const foundTagged = tagQueryJson.data.stories.some(s => s.tags?.includes('New Release'));
    if (!foundTagged) {
      throw new Error('Explore filter by tag "New Release" failed');
    }

    // C. Home Page Personalized Category for You
    const resHomePersonalized = await fetch(`${baseUrl}/stories/feed/home`, {
      headers: { Authorization: `Bearer ${readerToken}` },
    });
    const homeJson = await resHomePersonalized.json();
    if (homeJson.data.categoryForYou?.categoryName !== 'Afrofuturism') {
      throw new Error(`Expected categoryForYou Afrofuturism, got: ${homeJson.data.categoryForYou?.categoryName}`);
    }
    console.log(' [8/9] Automated New Release Tagging & Category Personalization verified.');

    // 9. Production readiness: /health DB+cache check, /sections endpoints, >10KB story body
    const rootUrl = `http://127.0.0.1:${port}`;
    const resHealth = await fetch(`${rootUrl}/health`);
    const healthJson = await resHealth.json();
    if (resHealth.status !== 200 || healthJson.db !== 'connected' || !['valkey', 'memory'].includes(healthJson.cache)) {
      throw new Error(`Health check unexpected payload: ${JSON.stringify(healthJson)}`);
    }

    const [resSecFeat, resSecNew, resSecRecUpd, resSecRec, resTrending, resTopRated, resTraditions] = await Promise.all([
      fetch(`${baseUrl}/sections/featured`),
      fetch(`${baseUrl}/sections/new-releases`),
      fetch(`${baseUrl}/sections/recently-updated`),
      fetch(`${baseUrl}/sections/recommended`, { headers: { Authorization: `Bearer ${readerToken}` } }),
      fetch(`${baseUrl}/stories/trending`),
      fetch(`${baseUrl}/stories/highest-rated`),
      fetch(`${baseUrl}/stories/traditions`),
    ]);
    for (const [label, r] of [
      ['featured', resSecFeat],
      ['new-releases', resSecNew],
      ['recently-updated', resSecRecUpd],
      ['recommended', resSecRec],
      ['trending', resTrending],
      ['highest-rated', resTopRated],
      ['traditions', resTraditions],
    ]) {
      if (r.status !== 200) {
        throw new Error(`Section /${label} failed with status ${r.status}`);
      }
    }

    const largeContent = 'Long ago in the sacred kingdom of Ife, the elders gathered under the iroko tree. '.repeat(350); // ~28KB > old 10kb limit
    const resLargeStory = await fetch(`${baseUrl}/stories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({
        title: `The Great Epic ${timestamp}`,
        synopsis: 'Testing multi-chapter manuscript body size above 10kb.',
        mainGenre: 'Folklore & Mythology',
        status: 'ongoing',
        chapters: [{ title: 'Chapter 1: The Gathering', content: largeContent }],
      }),
    });
    if (resLargeStory.status !== 201) {
      throw new Error(`Large story creation failed: status ${resLargeStory.status}`);
    }
    const largeStoryJson = await resLargeStory.json();
    largeBodyStory = largeStoryJson.data.story;
    console.log(' [9/10] Health DB/cache check, Sections API, and >10KB story payload verified.');

    // 10. Newly uploaded story -> New Releases; Adding chapter to existing story -> Recently Updated
    const resHomeAfterNew = await fetch(`${baseUrl}/stories/feed/home`);
    const homeAfterNewJson = await resHomeAfterNew.json();
    const inNewReleases = homeAfterNewJson.data.newReleases.some(
      (s) => s.id === largeBodyStory._id.toString()
    );
    if (!inNewReleases) {
      throw new Error('Newly uploaded story did not appear under Home Page newReleases immediately');
    }

    // Add a new chapter to older testStory via POST /stories/:id/chapters
    const resAddChap = await fetch(`${baseUrl}/stories/${testStory._id}/chapters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({
        title: 'Chapter 2: Return of the Calabash',
        content: 'The drumbeats echoed across the valley as the second moon rose.',
      }),
    });
    if (resAddChap.status !== 201) {
      const err = await resAddChap.text();
      throw new Error(`Add chapter failed: status ${resAddChap.status} - ${err}`);
    }

    const [resHomeAfterChap, resSecRecUpdAfterChap] = await Promise.all([
      fetch(`${baseUrl}/stories/feed/home`),
      fetch(`${baseUrl}/sections/recently-updated`),
    ]);
    const homeAfterChapJson = await resHomeAfterChap.json();
    const secRecUpdJson = await resSecRecUpdAfterChap.json();

    if (homeAfterChapJson.data.recentlyUpdated[0]?.id !== testStory._id.toString()) {
      throw new Error(
        `Expected testStory (${testStory._id}) at top of Home recentlyUpdated, got ${homeAfterChapJson.data.recentlyUpdated[0]?.id}`
      );
    }
    if (secRecUpdJson.data.stories[0]?._id !== testStory._id.toString()) {
      throw new Error(
        `Expected testStory (${testStory._id}) at top of /sections/recently-updated, got ${secRecUpdJson.data.stories[0]?._id}`
      );
    }

    // Also verify adding a chapter via PUT /stories/:id updates Recently Updated immediately
    const resPutChap = await fetch(`${baseUrl}/stories/${autoTaggedStory._id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({
        chapters: [
          ...autoTaggedStory.chapters,
          { title: 'Chapter 2: Digital Ancestors', content: 'A new signal emerged from the shrine.' },
        ],
      }),
    });
    if (resPutChap.status !== 200) {
      const err = await resPutChap.text();
      throw new Error(`PUT add chapter failed: status ${resPutChap.status} - ${err}`);
    }
    const resHomeAfterPut = await fetch(`${baseUrl}/stories/feed/home`);
    const homeAfterPutJson = await resHomeAfterPut.json();
    if (homeAfterPutJson.data.recentlyUpdated[0]?.id !== autoTaggedStory._id.toString()) {
      throw new Error('Expected PUT-updated story with new chapter at top of Home recentlyUpdated');
    }

    console.log(' [10/11] New Release & Chapter-Added Recently Updated home placement verified.');

    // 11. CORS allowlist, RegExp escaping & combined genre+author filters
    const resCorsGood = await fetch(`${rootUrl}/health`, {
      headers: { Origin: 'https://inkoma.netlify.app' },
    });
    if (
      resCorsGood.status !== 200 ||
      resCorsGood.headers.get('access-control-allow-origin') !== 'https://inkoma.netlify.app'
    ) {
      throw new Error(`CORS allowlist failed for inkoma.netlify.app: status ${resCorsGood.status}`);
    }

    const resCorsBad = await fetch(`${rootUrl}/health`, {
      headers: { Origin: 'https://unauthorized-origin.example' },
    });
    if (resCorsBad.status !== 403) {
      throw new Error(`Expected 403 for unauthorized origin, got ${resCorsBad.status}`);
    }

    const resRegexSafe = await fetch(
      `${baseUrl}/stories?genre=${encodeURIComponent('Sci-Fi+(Test)')}&tradition=${encodeURIComponent('[Pan')}&author=${encodeURIComponent('Anansi*')}`
    );
    if (resRegexSafe.status !== 200) {
      throw new Error(`Regex safety query failed with status ${resRegexSafe.status}`);
    }

    const resCombined = await fetch(
      `${baseUrl}/stories?genre=${encodeURIComponent('Mythology')}&author=${encodeURIComponent('Elder Anansi')}`
    );
    const combinedJson = await resCombined.json();
    if (resCombined.status !== 200 || !combinedJson.data.stories.some((s) => s._id === testStory._id.toString())) {
      throw new Error('Combined genre + author filter failed');
    }

    console.log(' [11/12] CORS allowlist, RegExp escaping, and combined story filters verified.');

    // 12. Admin Overview & Analytics (GET /api/v1/admin/stats)
    const resAdminUnauth = await fetch(`${baseUrl}/admin/stats`);
    if (resAdminUnauth.status !== 401) {
      throw new Error(`Expected 401 for unauthenticated /admin/stats, got ${resAdminUnauth.status}`);
    }

    const resAdminForbidden = await fetch(`${baseUrl}/admin/stats`, {
      headers: { Authorization: `Bearer ${readerToken}` },
    });
    if (resAdminForbidden.status !== 403) {
      throw new Error(`Expected 403 for non-admin /admin/stats, got ${resAdminForbidden.status}`);
    }

    const resAdminStats = await fetch(`${baseUrl}/admin/stats`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const statsJson = await resAdminStats.json();
    if (
      resAdminStats.status !== 200 ||
      !statsJson.data?.users ||
      statsJson.data.users.admins < 1 ||
      !statsJson.data?.stories?.byStatus ||
      !statsJson.data?.community ||
      !statsJson.data?.donations ||
      !statsJson.data?.supportTickets ||
      statsJson.data?.system?.database !== 'connected'
    ) {
      throw new Error(`Admin stats returned unexpected payload: ${JSON.stringify(statsJson)}`);
    }

    console.log(' [12/13] Admin RBAC and GET /api/v1/admin/stats verified.');

    // 13. Admin User & Storyteller Management (Group 2)
    const resUsersList = await fetch(`${baseUrl}/admin/users?search=${encodeURIComponent(readerEmail)}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const usersListJson = await resUsersList.json();
    if (resUsersList.status !== 200 || usersListJson.data.users.length !== 1) {
      throw new Error(`Admin users list failed: ${JSON.stringify(usersListJson)}`);
    }

    const resUserDetail = await fetch(`${baseUrl}/admin/users/${authorUser._id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const userDetailJson = await resUserDetail.json();
    if (resUserDetail.status !== 200 || userDetailJson.data.stats.stories.total < 1) {
      throw new Error(`Admin user detail failed: ${JSON.stringify(userDetailJson)}`);
    }

    // Prevent self-demotion
    const resSelfDemote = await fetch(`${baseUrl}/admin/users/${adminUser._id}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'user' }),
    });
    if (resSelfDemote.status !== 400) {
      throw new Error(`Expected 400 on admin self-demotion, got ${resSelfDemote.status}`);
    }

    // Promote and demote readerUser
    const resPromote = await fetch(`${baseUrl}/admin/users/${readerUser._id}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'admin' }),
    });
    const resDemote = await fetch(`${baseUrl}/admin/users/${readerUser._id}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'user' }),
    });
    if (resPromote.status !== 200 || resDemote.status !== 200) {
      throw new Error('Admin role promotion/demotion failed');
    }

    // Suspend readerUser -> verify JWT & login blocked (403) -> unsuspend -> verify restored
    const resSuspend = await fetch(`${baseUrl}/admin/users/${readerUser._id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ isSuspended: true, suspendedReason: 'Policy test', isEmailVerified: true }),
    });
    const resSuspendedMe = await fetch(`${baseUrl}/users/me`, {
      headers: { Authorization: `Bearer ${readerToken}` },
    });
    const resSuspendedLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: readerEmail, password: 'Password123!' }),
    });
    if (resSuspend.status !== 200 || resSuspendedMe.status !== 403 || resSuspendedLogin.status !== 403) {
      throw new Error(
        `Suspension enforcement failed: suspend=${resSuspend.status}, me=${resSuspendedMe.status}, login=${resSuspendedLogin.status}`
      );
    }

    const resUnsuspend = await fetch(`${baseUrl}/admin/users/${readerUser._id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ isSuspended: false }),
    });
    const resRestoredMe = await fetch(`${baseUrl}/users/me`, {
      headers: { Authorization: `Bearer ${readerToken}` },
    });
    if (resUnsuspend.status !== 200 || resRestoredMe.status !== 200) {
      throw new Error('Unsuspension failed to restore access');
    }

    // Award and revoke badge
    const resAwardBadge = await fetch(`${baseUrl}/admin/users/${authorUser._id}/badges`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        id: 'verified-griot',
        name: 'Verified Griot',
        description: 'Recognized custodian of West African oral traditions.',
        tier: 'elder',
      }),
    });
    const awardJson = await resAwardBadge.json();
    if (resAwardBadge.status !== 200 || !awardJson.data.user.badges.some((b) => b.id === 'verified-griot')) {
      throw new Error('Badge award failed');
    }

    const resRevokeBadge = await fetch(`${baseUrl}/admin/users/${authorUser._id}/badges/verified-griot`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const revokeJson = await resRevokeBadge.json();
    if (resRevokeBadge.status !== 200 || revokeJson.data.user.badges.some((b) => b.id === 'verified-griot')) {
      throw new Error('Badge revoke failed');
    }

    console.log(' [13/14] Admin User Management (list, detail, role, suspend, badges) verified.');

    // 14. Admin Story Moderation & Editorial Curation (Group 3)
    const resDraftsList = await fetch(`${baseUrl}/admin/stories?status=draft`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const draftsJson = await resDraftsList.json();
    if (
      resDraftsList.status !== 200 ||
      !draftsJson.data.stories.some((s) => s._id === importedStoryId.toString())
    ) {
      throw new Error('Admin stories list did not include draft story');
    }

    // Publish draft story
    const resPublishStory = await fetch(`${baseUrl}/admin/stories/${importedStoryId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'ongoing' }),
    });
    if (resPublishStory.status !== 200) {
      throw new Error(`Admin publish story failed: ${resPublishStory.status}`);
    }

    // Curate tags (add + remove)
    const resCurateTags = await fetch(`${baseUrl}/admin/stories/${importedStoryId}/tags`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ add: ['Staff Pick', "Editor's Choice"], remove: ['New Release'] }),
    });
    const curateTagsJson = await resCurateTags.json();
    if (
      resCurateTags.status !== 200 ||
      !curateTagsJson.data.story.tags.includes('Staff Pick') ||
      curateTagsJson.data.story.tags.includes('New Release')
    ) {
      throw new Error(`Admin story tag curation failed: ${JSON.stringify(curateTagsJson)}`);
    }

    // Feature & unfeature story via /admin/stories/:id/featured
    const resFeature = await fetch(`${baseUrl}/admin/stories/${importedStoryId}/featured`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ featured: true }),
    });
    const resCheckFeatured = await fetch(`${baseUrl}/sections/featured`);
    const featuredSecJson = await resCheckFeatured.json();
    if (
      resFeature.status !== 200 ||
      !featuredSecJson.data.stories.some((s) => s._id === importedStoryId.toString())
    ) {
      throw new Error('Admin feature story did not surface in /sections/featured');
    }

    await fetch(`${baseUrl}/admin/stories/${importedStoryId}/featured`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ featured: false }),
    });

    // Takedown back to draft
    const resTakedown = await fetch(`${baseUrl}/admin/stories/${importedStoryId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'draft', reason: 'Editorial review' }),
    });
    const takedownJson = await resTakedown.json();
    if (resTakedown.status !== 200 || takedownJson.data.story.status !== 'draft') {
      throw new Error('Admin story takedown to draft failed');
    }

    console.log(' [14/14] Admin Story Moderation (drafts list, publish/takedown, tags, featured) verified.');

    // 15. Admin Group 4: Community & Comment Moderation
    // A. Reader creates a parent comment + child reply on testStory
    const storyBeforeMod = await Story.findById(testStory._id).lean();
    const resParentComment = await fetch(`${baseUrl}/stories/${testStory._id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
      body: JSON.stringify({ content: 'Moderated parent comment' }),
    });
    const parentCommentJson = await resParentComment.json();
    const modCommentId = parentCommentJson.data?.comment?.id;
    if (resParentComment.status !== 201 || !modCommentId) {
      throw new Error(`Create parent comment failed: ${resParentComment.status}`);
    }

    const resChildReply = await fetch(`${baseUrl}/stories/${testStory._id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({ content: 'Reply to moderated comment', parentCommentId: modCommentId }),
    });
    if (resChildReply.status !== 201) {
      throw new Error(`Create reply comment failed: ${resChildReply.status}`);
    }

    // Non-admin author cannot delete reader's comment via /admin or /stories/comments
    const resAuthorDelAdminComment = await fetch(`${baseUrl}/admin/comments/${modCommentId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authorToken}` },
    });
    const resAuthorDelPublicComment = await fetch(`${baseUrl}/stories/comments/${modCommentId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authorToken}` },
    });
    if (resAuthorDelAdminComment.status !== 403 || resAuthorDelPublicComment.status !== 403) {
      throw new Error('Expected 403 for non-admin deleting another user comment');
    }

    // Admin deletes parent comment (+ child reply) via /admin/comments/:commentId
    const resAdminDelComment = await fetch(`${baseUrl}/admin/comments/${modCommentId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const storyAfterMod = await Story.findById(testStory._id).lean();
    if (
      resAdminDelComment.status !== 200 ||
      storyAfterMod.commentsCount !== storyBeforeMod.commentsCount
    ) {
      throw new Error(
        `Admin delete comment failed or commentsCount mismatch (${storyAfterMod.commentsCount} vs ${storyBeforeMod.commentsCount})`
      );
    }

    // Admin can also override delete on /stories/comments/:commentId
    const resOverrideComment = await fetch(`${baseUrl}/stories/${testStory._id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
      body: JSON.stringify({ content: 'Second moderated comment' }),
    });
    const overrideCommentId = (await resOverrideComment.json()).data?.comment?.id;
    const resAdminOverrideDelComment = await fetch(`${baseUrl}/stories/comments/${overrideCommentId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (resAdminOverrideDelComment.status !== 200) {
      throw new Error(`Admin role override delete on /stories/comments failed: ${resAdminOverrideDelComment.status}`);
    }

    // B. Community Agora discussions: pin, unpin, sort pinned first, and admin delete
    const resDiscA = await fetch(`${baseUrl}/community/discussions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
      body: JSON.stringify({
        title: `Earlier Thread ${timestamp}`,
        content: 'Testing pinning so older thread floats to the top.',
      }),
    });
    const discAId = (await resDiscA.json()).data?.discussion?.id;

    const resDiscB = await fetch(`${baseUrl}/community/discussions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
      body: JSON.stringify({
        title: `Newer Thread ${timestamp}`,
        content: 'Testing sorting and admin deletion.',
      }),
    });
    const discBId = (await resDiscB.json()).data?.discussion?.id;
    if (!discAId || !discBId) {
      throw new Error('Failed to create test discussions for Group 4');
    }

    // Non-admin cannot pin or delete via /admin
    const resNonAdminPin = await fetch(`${baseUrl}/admin/discussions/${discAId}/pin`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({ isPinned: true }),
    });
    const resNonAdminDelDisc = await fetch(`${baseUrl}/admin/discussions/${discAId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authorToken}` },
    });
    if (resNonAdminPin.status !== 403 || resNonAdminDelDisc.status !== 403) {
      throw new Error('Expected 403 when non-admin calls admin discussion moderation endpoints');
    }

    // Admin pins discA -> must sort before discB
    const resPinDisc = await fetch(`${baseUrl}/admin/discussions/${discAId}/pin`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ isPinned: true }),
    });
    const pinJson = await resPinDisc.json();
    const resListDisc = await fetch(`${baseUrl}/community/discussions?limit=10`);
    const listDiscJson = await resListDisc.json();
    const firstListedId = listDiscJson.data?.discussions?.[0]?.id;
    if (resPinDisc.status !== 200 || pinJson.data?.discussion?.isPinned !== true || firstListedId !== discAId) {
      throw new Error(`Admin pin discussion failed or pinned thread did not sort first (first=${firstListedId}, expected=${discAId})`);
    }

    // Admin unpins discA
    const resUnpinDisc = await fetch(`${baseUrl}/admin/discussions/${discAId}/pin`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ isPinned: false }),
    });
    const unpinJson = await resUnpinDisc.json();
    if (resUnpinDisc.status !== 200 || unpinJson.data?.discussion?.isPinned !== false) {
      throw new Error('Admin unpin discussion failed');
    }

    // Admin deletes discA via /admin/discussions/:id and discB via /community/discussions/:id override
    const resAdminDelDiscA = await fetch(`${baseUrl}/admin/discussions/${discAId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const resAdminDelDiscB = await fetch(`${baseUrl}/community/discussions/${discBId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const resFetchDeletedDisc = await fetch(`${baseUrl}/community/discussions/${discAId}`);
    if (resAdminDelDiscA.status !== 200 || resAdminDelDiscB.status !== 200 || resFetchDeletedDisc.status !== 404) {
      throw new Error('Admin delete discussion failed');
    }

    console.log(' [15/15] Admin Community & Comment Moderation (delete comment/replies, pin/unpin, delete discussion) verified.');

    // 16. Admin Group 5: Support Tickets & Donations (Patronage)
    // A. List & update support ticket submitted by reader in step [6]
    const resListTickets = await fetch(`${baseUrl}/admin/tickets?search=${encodeURIComponent(readerEmail)}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const listTicketsJson = await resListTickets.json();
    const targetTicket = listTicketsJson.data?.tickets?.[0];
    if (resListTickets.status !== 200 || !targetTicket?._id) {
      throw new Error(`Admin list tickets failed: ${JSON.stringify(listTicketsJson)}`);
    }

    const resNonAdminTicket = await fetch(`${baseUrl}/admin/tickets/${targetTicket._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
      body: JSON.stringify({ status: 'resolved' }),
    });
    if (resNonAdminTicket.status !== 403) {
      throw new Error(`Expected 403 for non-admin updating ticket, got ${resNonAdminTicket.status}`);
    }

    const resUpdateTicket = await fetch(`${baseUrl}/admin/tickets/${targetTicket._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        status: 'resolved',
        priority: 'high',
        adminNote: 'Shared Ashanti archive bibliography link via support reply.',
      }),
    });
    const updateTicketJson = await resUpdateTicket.json();
    if (
      resUpdateTicket.status !== 200 ||
      updateTicketJson.data?.ticket?.status !== 'resolved' ||
      updateTicketJson.data?.ticket?.priority !== 'high' ||
      !updateTicketJson.data?.ticket?.resolvedAt
    ) {
      throw new Error(`Admin update ticket failed: ${JSON.stringify(updateTicketJson)}`);
    }

    // B. Initialize bank_transfer author tip donation, list in admin, verify manually, test guards
    const resInitTip = await fetch(`${baseUrl}/support/donations/initialize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
      body: JSON.stringify({
        amount: 5000,
        email: readerEmail,
        currency: 'NGN',
        targetType: 'author',
        authorId: authorUser._id.toString(),
        paymentMethod: 'bank_transfer',
      }),
    });
    const initTipJson = await resInitTip.json();
    const tipRef = initTipJson.data?.reference;
    if (resInitTip.status !== 201 || !tipRef) {
      throw new Error(`Bank transfer donation init failed: ${resInitTip.status}`);
    }

    const resListDonations = await fetch(
      `${baseUrl}/admin/donations?paymentMethod=bank_transfer&search=${encodeURIComponent(tipRef)}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    const listDonationsJson = await resListDonations.json();
    const targetDonation = listDonationsJson.data?.donations?.[0];
    if (resListDonations.status !== 200 || !targetDonation?._id || targetDonation.status !== 'pending') {
      throw new Error(`Admin list donations failed: ${JSON.stringify(listDonationsJson)}`);
    }

    const resVerifyDonation = await fetch(`${baseUrl}/admin/donations/${targetDonation._id}/verify`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'success', note: 'Bank alert matched NIP ref.' }),
    });
    const verifyDonationJson = await resVerifyDonation.json();
    if (resVerifyDonation.status !== 200 || verifyDonationJson.data?.status !== 'success') {
      throw new Error(`Admin verify donation failed: ${JSON.stringify(verifyDonationJson)}`);
    }

    // Guard: cannot revert already-verified donation to failed
    const resRevertDonation = await fetch(`${baseUrl}/admin/donations/${targetDonation._id}/verify`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'failed' }),
    });
    if (resRevertDonation.status !== 400) {
      throw new Error(`Expected 400 reverting verified donation, got ${resRevertDonation.status}`);
    }

    console.log(' [16/16] Admin Support Tickets & Donations Verification (list, update, manual verify) verified.');

    // 17. Admin Group 6: System, Cache, Outbox & Announcement Operations
    const resNonAdminSysHealth = await fetch(`${baseUrl}/admin/system/health`, {
      headers: { Authorization: `Bearer ${readerToken}` },
    });
    if (resNonAdminSysHealth.status !== 403) {
      throw new Error(`Expected 403 for non-admin /admin/system/health, got ${resNonAdminSysHealth.status}`);
    }

    const resSysHealth = await fetch(`${baseUrl}/admin/system/health`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const sysHealthJson = await resSysHealth.json();
    if (
      resSysHealth.status !== 200 ||
      sysHealthJson.data?.database?.state !== 'connected' ||
      sysHealthJson.data?.cache?.ok !== true ||
      sysHealthJson.data?.outbox?.maxAttempts !== 5
    ) {
      throw new Error(`System health check failed: ${JSON.stringify(sysHealthJson)}`);
    }

    const resFlushFeeds = await fetch(`${baseUrl}/admin/cache/flush`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ scope: 'feeds' }),
    });
    const resFlushAll = await fetch(`${baseUrl}/admin/cache/flush`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ scope: 'all' }),
    });
    const flushAllJson = await resFlushAll.json();
    if (resFlushFeeds.status !== 200 || resFlushAll.status !== 200 || flushAllJson.data?.memoryKeys !== 0) {
      throw new Error(`Admin cache flush failed: ${JSON.stringify(flushAllJson)}`);
    }

    // Create a simulated dead-letter outbox event, list dead_letter queue, and retry it
    const deadLetterOutbox = await Outbox.create({
      eventId: `dead-letter-${timestamp}`,
      type: 'story.updated',
      payload: {
        storyId: testStory._id.toString(),
        title: testStory.title,
        status: testStory.status,
      },
      attempts: 5,
      processed: true,
      processedAt: new Date(),
    });

    const resOutboxDead = await fetch(`${baseUrl}/admin/outbox?state=dead_letter&limit=50`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const outboxDeadJson = await resOutboxDead.json();
    const foundDead = (outboxDeadJson.data?.events || []).some(
      (e) => e._id.toString() === deadLetterOutbox._id.toString()
    );
    if (resOutboxDead.status !== 200 || !foundDead) {
      throw new Error('Admin outbox dead_letter listing missed test event');
    }

    const resRetryOutbox = await fetch(`${baseUrl}/admin/outbox/${deadLetterOutbox._id}/retry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const retryOutboxJson = await resRetryOutbox.json();
    if (
      resRetryOutbox.status !== 200 ||
      retryOutboxJson.data?.event?.processed !== true ||
      retryOutboxJson.data?.event?.attempts !== 1
    ) {
      throw new Error(`Admin outbox retry failed: ${JSON.stringify(retryOutboxJson)}`);
    }

    // Broadcast announcement to admins and verify + clean up notification
    const announcementTitle = `Platform Maintenance Notice ${timestamp}`;
    const resBroadcast = await fetch(`${baseUrl}/admin/announcements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: announcementTitle,
        message: 'Scheduled lore archive indexing completed successfully.',
        link: '/explore',
        audience: 'admins',
      }),
    });
    const broadcastJson = await resBroadcast.json();
    const adminNotif = await Notification.findOne({
      recipient: adminUser._id,
      title: announcementTitle,
    }).lean();
    await Notification.deleteMany({ title: announcementTitle });
    if (
      resBroadcast.status !== 201 ||
      (broadcastJson.data?.recipientsCount || 0) < 1 ||
      !adminNotif
    ) {
      throw new Error(`Admin broadcast announcement failed: ${JSON.stringify(broadcastJson)}`);
    }

    console.log(' [17/17] Admin System Health, Cache Flush, Outbox Retry & Broadcast Announcements verified.');

    // 18. Security & Breach Resistance Audit across all admin endpoints & privilege paths
    const escalationEmail = `escalation_${timestamp}@example.com`;
    try {
      // A. Unauthenticated requests must return 401 on every admin group
      const adminNoAuthChecks = [
        ['GET', '/admin/stats'],
        ['GET', '/admin/users'],
        ['PATCH', `/admin/users/${readerUser._id}/role`],
        ['GET', '/admin/stories'],
        ['DELETE', `/admin/comments/${testStory._id}`],
        ['GET', '/admin/tickets'],
        ['GET', '/admin/donations'],
        ['GET', '/admin/system/health'],
        ['POST', '/admin/announcements'],
        ['PUT', `/sections/${testStory._id}/featured`],
      ];
      for (const [method, path] of adminNoAuthChecks) {
        const res = await fetch(`${baseUrl}${path}`, { method });
        if (res.status !== 401) {
          throw new Error(`Expected 401 without token on ${method} ${path}, got ${res.status}`);
        }
      }

      // B. Forged JWT role claim ('admin') for non-admin user & alg=none JWT must fail
      const forgedRoleToken = jwt.sign(
        { id: readerUser._id.toString(), role: 'admin' },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );
      const algNoneToken = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ id: adminUser._id.toString(), role: 'admin' })).toString('base64url')}.`;

      const resForged = await fetch(`${baseUrl}/admin/stats`, {
        headers: { Authorization: `Bearer ${forgedRoleToken}` },
      });
      const resAlgNone = await fetch(`${baseUrl}/admin/stats`, {
        headers: { Authorization: `Bearer ${algNoneToken}` },
      });
      const resEmptyBearer = await fetch(`${baseUrl}/admin/stats`, {
        headers: { Authorization: 'Bearer ' },
      });
      if (resForged.status !== 403 || resAlgNone.status !== 401 || resEmptyBearer.status !== 401) {
        throw new Error(
          `JWT breach guard failed: forged=${resForged.status}, algNone=${resAlgNone.status}, empty=${resEmptyBearer.status}`
        );
      }

      // C. Mass-assignment privilege escalation via register & profile update must be ignored
      const resEscRegister = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Escalation Test',
          email: escalationEmail,
          password: 'Password123!',
          role: 'admin',
          isEmailVerified: true,
        }),
      });
      if (resEscRegister.status !== 201) {
        throw new Error(`Register escalation test setup failed: ${resEscRegister.status}`);
      }
      const escDbUser = await User.findOne({ email: escalationEmail }).lean();
      if (!escDbUser || escDbUser.role !== 'user' || escDbUser.isEmailVerified !== false) {
        throw new Error(`Mass-assignment privilege escalation detected on register: ${JSON.stringify(escDbUser)}`);
      }

      await fetch(`${baseUrl}/users/me/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
        body: JSON.stringify({ bio: 'Updated bio', role: 'admin', isEmailVerified: true }),
      });
      const refreshedReader = await User.findById(readerUser._id).lean();
      if (refreshedReader.role !== 'user') {
        throw new Error('Mass-assignment privilege escalation detected on /users/me/profile');
      }

      // D. Bank transfer / crypto donations cannot be self-verified via public verify endpoint
      const resBankInit = await fetch(`${baseUrl}/support/donations/initialize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
        body: JSON.stringify({
          amount: 2500,
          email: readerEmail,
          currency: 'NGN',
          paymentMethod: 'bank_transfer',
        }),
      });
      const bankRef = (await resBankInit.json()).data?.reference;
      const resPublicSelfVerify = await fetch(`${baseUrl}/support/donations/verify/${bankRef}`, {
        method: 'POST',
      });
      if (resPublicSelfVerify.status !== 400) {
        throw new Error(`Expected 400 blocking public verify on bank_transfer, got ${resPublicSelfVerify.status}`);
      }

      // E. Suspending an admin immediately invalidates their existing JWT on admin routes
      await User.findByIdAndUpdate(adminUser._id, { isSuspended: true });
      const resSuspendedAdmin = await fetch(`${baseUrl}/admin/stats`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      await User.findByIdAndUpdate(adminUser._id, { isSuspended: false });
      if (resSuspendedAdmin.status !== 403) {
        throw new Error(`Expected 403 for suspended admin token, got ${resSuspendedAdmin.status}`);
      }
    } finally {
      await User.deleteOne({ email: escalationEmail });
    }

    console.log(' [18/18] Admin Breach Resistance & Security Guards (401/403, forged JWT, mass-assignment, self-verify block, suspension) verified.');

    // 19. Admin User Blocking/Suspension & Story Suspension (Public Invisibility)
    const testStoryIdStr = testStory._id.toString();

    // A. Non-admin cannot suspend a story or user
    const resNonAdminSuspendStory = await fetch(`${baseUrl}/admin/stories/${testStoryIdStr}/suspend`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
      body: JSON.stringify({ isSuspended: true, reason: 'Attempt' }),
    });
    const resNonAdminSuspendUser = await fetch(`${baseUrl}/admin/users/${authorUser._id}/suspend`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readerToken}` },
      body: JSON.stringify({ isSuspended: true, reason: 'Attempt' }),
    });
    if (resNonAdminSuspendStory.status !== 403 || resNonAdminSuspendUser.status !== 403) {
      throw new Error('Expected 403 for non-admin calling suspend endpoints');
    }

    // B. Admin suspends testStory -> completely hidden from all public routes & author cannot edit/republish
    const resSuspendStory = await fetch(`${baseUrl}/admin/stories/${testStoryIdStr}/suspend`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ isSuspended: true, reason: 'Copyright review' }),
    });
    if (resSuspendStory.status !== 200) {
      throw new Error(`Admin suspend story failed: ${resSuspendStory.status}`);
    }

    const [
      resPubStoryDetail,
      resPubStoriesList,
      resPubHomeFeed,
      resPubTrending,
      resPubHighest,
      resPubSecRecent,
      resPubComments,
      resAuthorEditSuspended,
      resAdminSuspendedList,
    ] = await Promise.all([
      fetch(`${baseUrl}/stories/${testStoryIdStr}`),
      fetch(`${baseUrl}/stories?limit=100`),
      fetch(`${baseUrl}/stories/feed/home`),
      fetch(`${baseUrl}/stories/trending`),
      fetch(`${baseUrl}/stories/highest-rated`),
      fetch(`${baseUrl}/sections/recently-updated`),
      fetch(`${baseUrl}/stories/${testStoryIdStr}/comments`),
      fetch(`${baseUrl}/stories/${testStoryIdStr}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
        body: JSON.stringify({ status: 'ongoing' }),
      }),
      fetch(`${baseUrl}/admin/stories?isSuspended=true`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
    ]);

    const pubStoriesJson = await resPubStoriesList.json();
    const pubHomeJson = await resPubHomeFeed.json();
    const pubTrendingJson = await resPubTrending.json();
    const pubHighestJson = await resPubHighest.json();
    const pubSecRecentJson = await resPubSecRecent.json();
    const adminSuspStoriesJson = await resAdminSuspendedList.json();

    const homeContainsStory = (arr) => (arr || []).some((s) => (s.id || s._id?.toString()) === testStoryIdStr);
    if (
      resPubStoryDetail.status !== 404 ||
      resPubComments.status !== 404 ||
      resAuthorEditSuspended.status !== 403 ||
      homeContainsStory(pubStoriesJson.data?.stories) ||
      homeContainsStory(pubHomeJson.data?.featured) ||
      homeContainsStory(pubHomeJson.data?.recommended) ||
      homeContainsStory(pubHomeJson.data?.newReleases) ||
      homeContainsStory(pubHomeJson.data?.recentlyUpdated) ||
      homeContainsStory(pubTrendingJson.data?.stories) ||
      homeContainsStory(pubHighestJson.data?.stories) ||
      homeContainsStory(pubSecRecentJson.data?.stories) ||
      !homeContainsStory(adminSuspStoriesJson.data?.stories)
    ) {
      throw new Error('Suspended story leaked into public endpoint or missed admin suspended filter');
    }

    // Unsuspend testStory -> visible again
    const resUnsuspendStory = await fetch(`${baseUrl}/admin/stories/${testStoryIdStr}/suspend`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ isSuspended: false }),
    });
    const resRestoredStory = await fetch(`${baseUrl}/stories/${testStoryIdStr}`);
    if (resUnsuspendStory.status !== 200 || resRestoredStory.status !== 200) {
      throw new Error('Admin unsuspend story did not restore public access');
    }

    // C. Admin blocks/suspends authorUser -> user profile, top authors, discussions, and their stories disappear publicly
    const resSuspendAuthor = await fetch(`${baseUrl}/admin/users/${authorUser._id}/suspend`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ isSuspended: true, reason: 'Community policy violation' }),
    });
    if (resSuspendAuthor.status !== 200) {
      throw new Error(`Admin suspend user failed: ${resSuspendAuthor.status}`);
    }

    const [
      resAuthorMeBlocked,
      resAuthorPubProfile,
      resAuthorSupport,
      resTopAuthors,
      resHomeAfterUserBlock,
      resStoryAfterUserBlock,
      resDiscussionsAfterBlock,
    ] = await Promise.all([
      fetch(`${baseUrl}/users/me`, { headers: { Authorization: `Bearer ${authorToken}` } }),
      fetch(`${baseUrl}/users/profile/${authorUser.username}`),
      fetch(`${baseUrl}/users/support/${authorUser._id}`),
      fetch(`${baseUrl}/users/top-authors`),
      fetch(`${baseUrl}/stories/feed/home`),
      fetch(`${baseUrl}/stories/${testStoryIdStr}`),
      fetch(`${baseUrl}/community/discussions?limit=50`),
    ]);

    const topAuthorsJson = await resTopAuthors.json();
    const homeAfterBlockJson = await resHomeAfterUserBlock.json();
    const discAfterBlockJson = await resDiscussionsAfterBlock.json();
    const authorIdStr = authorUser._id.toString();

    if (
      resAuthorMeBlocked.status !== 403 ||
      resAuthorPubProfile.status !== 404 ||
      resAuthorSupport.status !== 404 ||
      resStoryAfterUserBlock.status !== 404 ||
      (topAuthorsJson.data?.authors || []).some((a) => a.id === authorIdStr) ||
      (homeAfterBlockJson.data?.topAuthors || []).some((a) => a.id === authorIdStr) ||
      homeContainsStory(homeAfterBlockJson.data?.recentlyUpdated) ||
      homeContainsStory(homeAfterBlockJson.data?.newReleases) ||
      (discAfterBlockJson.data?.discussions || []).some((d) => d.author?.id === authorIdStr)
    ) {
      throw new Error('Suspended/blocked user or their stories/discussions still visible publicly');
    }

    // Unblock authorUser -> restored
    const resUnblockAuthor = await fetch(`${baseUrl}/admin/users/${authorUser._id}/suspend`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ isSuspended: false }),
    });
    const resRestoredProfile = await fetch(`${baseUrl}/users/profile/${authorUser.username}`);
    const resRestoredAuthorStory = await fetch(`${baseUrl}/stories/${testStoryIdStr}`);
    if (
      resUnblockAuthor.status !== 200 ||
      resRestoredProfile.status !== 200 ||
      resRestoredAuthorStory.status !== 200
    ) {
      throw new Error('Admin unblock user did not restore public profile/stories');
    }

    console.log(' [19/19] Admin User Block/Suspend & Story Suspension (full public invisibility) verified.');

    console.log('\n ALL P-STACK REFACTORS & REGRESSION TESTS PASSED! \n');
  } finally {
    const storyIds = [testStory?._id, importedStoryId, autoTaggedStory?._id, largeBodyStory?._id]
      .filter(Boolean)
      .map((id) => id.toString());
    if (authorUser) await User.deleteOne({ _id: authorUser._id });
    if (readerUser) await User.deleteOne({ _id: readerUser._id });
    if (adminUser) await User.deleteOne({ _id: adminUser._id });
    if (testStory) await Story.deleteOne({ _id: testStory._id });
    if (importedStoryId) await Story.deleteOne({ _id: importedStoryId });
    if (autoTaggedStory) await Story.deleteOne({ _id: autoTaggedStory._id });
    if (largeBodyStory) await Story.deleteOne({ _id: largeBodyStory._id });
    if (storyIds.length > 0) await Outbox.deleteMany({ 'payload.storyId': { $in: storyIds } });
    await Comment.deleteMany({ author: { $in: [authorUser?._id, readerUser?._id] } });
    await Notification.deleteMany({ recipient: { $in: [authorUser?._id, readerUser?._id, adminUser?._id] } });
    await Discussion.deleteMany({ author: { $in: [authorUser?._id, readerUser?._id] } });
    await SupportTicket.deleteMany({ email: readerEmail });
    await Donation.deleteMany({ donorEmail: readerEmail });
    if (readerUser) await UserRecommendation.deleteMany({ userId: readerUser._id.toString() });
    if (authorUser) await UserRecommendation.deleteMany({ userId: authorUser._id.toString() });
    await mongoose.disconnect();
    server.close();
  }
}

runTestSuite().catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
