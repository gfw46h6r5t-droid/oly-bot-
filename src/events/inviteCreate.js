'use strict';
const { onInviteCreate } = require('../growth/tracker');

module.exports = { name: 'inviteCreate', execute(invite) { onInviteCreate(invite); } };
