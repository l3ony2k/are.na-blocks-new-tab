import { isFirefox, permissions } from "./extension-api.js";

export const ARENA_AUTHENTICATION_PERMISSION = Object.freeze({
    data_collection: Object.freeze(["authenticationInfo"])
});

export const isArenaAuthenticationPermissionChange = (change) =>
    Array.isArray(change?.data_collection) && change.data_collection.includes("authenticationInfo");

export const hasArenaAuthenticationPermission = async () => {
    if (!isFirefox) {
        return true;
    }
    return Boolean(await permissions?.contains(ARENA_AUTHENTICATION_PERMISSION));
};

export const requestArenaAuthenticationPermission = async () => {
    if (!isFirefox) {
        return true;
    }
    return Boolean(await permissions?.request(ARENA_AUTHENTICATION_PERMISSION));
};

export const removeArenaAuthenticationPermission = async () => {
    if (!isFirefox) {
        return false;
    }
    return Boolean(await permissions?.remove(ARENA_AUTHENTICATION_PERMISSION));
};

export const assertArenaAuthenticationPermission = async () => {
    if (!(await hasArenaAuthenticationPermission())) {
        throw new Error("Are.na authentication data permission is not granted.");
    }
};
