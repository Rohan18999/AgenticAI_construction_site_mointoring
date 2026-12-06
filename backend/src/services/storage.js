import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import config from '../config/index.js';
import ApiError from '../utils/ApiError.js';

const CATEGORIES = new Set(['original', 'annotated', 'insurance']);

const EXTENSIONS = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-msvideo': '.avi',
  'video/x-matroska': '.mkv',
  'video/m4v': '.m4v',
};

export async function ensureDirs() {
  await Promise.all(
    [...CATEGORIES].map((category) =>
      fs.mkdir(path.join(config.upload.dir, category), { recursive: true }),
    ),
  );
}

export function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function extensionFor(mimetype) {
  return EXTENSIONS[mimetype] || '.jpg';
}

export function categoryDir(category) {
  if (!CATEGORIES.has(category)) throw ApiError.badRequest('Unknown file category');
  return path.join(config.upload.dir, category);
}

/**
 * Persist a buffer with a server-generated UUID filename. Client filenames are
 * never trusted (path-traversal defence).
 */
export async function saveBuffer(category, buffer, mimetype) {
  const dir = categoryDir(category);
  await fs.mkdir(dir, { recursive: true });
  const filename = `${crypto.randomUUID()}${extensionFor(mimetype)}`;
  await fs.writeFile(path.join(dir, filename), buffer);
  return {
    filename,
    relativePath: `${category}/${filename}`,
    absolutePath: path.join(dir, filename),
  };
}

/** Resolve a relative path safely, refusing anything outside the uploads dir. */
export function resolveStoredPath(relativePath) {
  if (!relativePath || typeof relativePath !== 'string') {
    throw ApiError.notFound('File not found');
  }
  const absolute = path.resolve(config.upload.dir, relativePath);
  const uploadRoot = path.resolve(config.upload.dir);
  if (!absolute.startsWith(`${uploadRoot}${path.sep}`)) {
    throw ApiError.badRequest('Invalid file path');
  }
  return absolute;
}

export function resolveFile(category, filename) {
  if (!CATEGORIES.has(category)) throw ApiError.badRequest('Unknown file category');
  if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
    throw ApiError.badRequest('Invalid filename');
  }
  const dir = categoryDir(category);
  const absolute = path.resolve(dir, filename);
  if (!absolute.startsWith(`${path.resolve(dir)}${path.sep}`)) {
    throw ApiError.badRequest('Invalid filename');
  }
  return absolute;
}

export async function removeStoredFile(relativePath) {
  if (!relativePath) return;
  try {
    await fs.unlink(resolveStoredPath(relativePath));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export default {
  ensureDirs,
  sha256,
  saveBuffer,
  resolveStoredPath,
  resolveFile,
  removeStoredFile,
  extensionFor,
};
