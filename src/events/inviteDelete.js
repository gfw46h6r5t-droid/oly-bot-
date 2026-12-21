'use strict';
const { onInviteDelete } = require('../growth/tracker');

module.exports = { name: 'inviteDelete', execute(invite) { onInviteDelete(invite); } };
