import mongoose from 'mongoose';

const gmailAuthSchema = new mongoose.Schema(
  {
    email: { type: String, default: null },
    encryptedAccessToken: { type: String, default: null },
    encryptedRefreshToken: { type: String, default: null },
    expiryDate: { type: Number, default: null },
    needsReconnect: { type: Boolean, default: false },
    connectedAt: { type: Date, default: null },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 120,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    gmailAuth: {
      type: gmailAuthSchema,
      default: () => ({}),
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

export const User = mongoose.model('User', userSchema);
