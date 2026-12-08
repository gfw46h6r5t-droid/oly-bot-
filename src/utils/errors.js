'use strict';

/** Erreur dont le message est destiné à être montré tel quel à l'utilisateur. */
class UserError extends Error {
  constructor(message, code = 'USER_ERROR') {
    super(message);
    this.name = 'UserError';
    this.code = code;
  }
}

class InsufficientFunds extends UserError {
  constructor(message = 'Fonds insuffisants.') {
    super(message, 'INSUFFICIENT_FUNDS');
    this.name = 'InsufficientFunds';
  }
}

class CooldownError extends UserError {
  constructor(message, availableAt) {
    super(message, 'COOLDOWN');
    this.name = 'CooldownError';
    this.availableAt = availableAt;
  }
}

class PermissionError extends UserError {
  constructor(message = 'Tu n\'as pas la permission d\'utiliser cette commande.') {
    super(message, 'PERMISSION');
    this.name = 'PermissionError';
  }
}

module.exports = { UserError, InsufficientFunds, CooldownError, PermissionError };
