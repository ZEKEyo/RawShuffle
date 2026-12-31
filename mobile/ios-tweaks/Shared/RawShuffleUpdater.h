// RawShuffleUpdater.h — User-triggered self-update from the latest GitHub release.
// Runs inside the guest app, so it can also reach LiveContainer's shared-app tweak folder (hidden from Files).
// Makes no network request until the user taps "Check for Updates".
#import <Foundation/Foundation.h>
#import <CommonCrypto/CommonDigest.h>
#import <dlfcn.h>

NS_ASSUME_NONNULL_BEGIN

#ifndef RS_VERSION
#define RS_VERSION "0.0.0"
#endif

#define RS_UPDATE_MANIFEST_URL @"https://github.com/ZEKEyo/RawShuffle/releases/latest/download/livecontainer.json"

@interface RawShuffleUpdate : NSObject
@property (nonatomic, copy) NSString *version;
@property (nonatomic, strong) NSURL *downloadURL;
@property (nonatomic, copy) NSString *sha256;
@end

@implementation RawShuffleUpdate
@end

static NSError *rs_update_error(NSString *message) {
    return [NSError errorWithDomain:@"RawShuffleUpdater" code:1 userInfo:@{ NSLocalizedDescriptionKey: message }];
}

// Path this dylib was loaded from.
static NSString * _Nullable rs_update_own_path(void) {
    Dl_info info;
    if (!dladdr((const void *)&rs_update_own_path, &info) || !info.dli_fname) return nil;
    NSString *path = [NSFileManager.defaultManager stringWithFileSystemRepresentation:info.dli_fname length:strlen(info.dli_fname)];
    if (![path hasSuffix:@".dylib"] || ![NSFileManager.defaultManager fileExistsAtPath:path]) return nil;
    return path;
}

static BOOL rs_update_is_newer(NSString *candidate, NSString *installed) {
    return [candidate compare:installed options:NSNumericSearch] == NSOrderedDescending;
}

static NSString *rs_update_sha256(NSData *data) {
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
    NSMutableString *hex = [NSMutableString stringWithCapacity:CC_SHA256_DIGEST_LENGTH * 2];
    for (int i = 0; i < CC_SHA256_DIGEST_LENGTH; i++) [hex appendFormat:@"%02x", digest[i]];
    return hex;
}

static void rs_update_get(NSURL *url, void (^completion)(NSData * _Nullable data, NSError * _Nullable error)) {
    NSURLSessionConfiguration *cfg = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    cfg.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    cfg.timeoutIntervalForResource = 60.0;
    NSURLSession *session = [NSURLSession sessionWithConfiguration:cfg];
    [[session dataTaskWithRequest:[NSURLRequest requestWithURL:url]
                completionHandler:^(NSData * _Nullable data, NSURLResponse * _Nullable response, NSError * _Nullable error) {
        if (!error && [response isKindOfClass:[NSHTTPURLResponse class]]) {
            NSInteger status = [(NSHTTPURLResponse *)response statusCode];
            if (status != 200) error = rs_update_error([NSString stringWithFormat:@"GitHub returned HTTP %ld.", (long)status]);
        }
        if (!error && !data.length) error = rs_update_error(@"The download was empty.");
        completion(error ? nil : data, error);
    }] resume];
    [session finishTasksAndInvalidate];
}

static void rs_update_fetch_latest(NSURL *manifestURL, NSString *assetName, void (^completion)(RawShuffleUpdate * _Nullable update, NSError * _Nullable error)) {
    rs_update_get(manifestURL, ^(NSData * _Nullable data, NSError * _Nullable error) {
        if (!data) { completion(nil, error); return; }
        NSDictionary *root = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        NSDictionary *tweaks = [root isKindOfClass:[NSDictionary class]] ? root[@"tweaks"] : nil;
        NSDictionary *entry = [tweaks isKindOfClass:[NSDictionary class]] ? tweaks[assetName] : nil;
        if (![entry isKindOfClass:[NSDictionary class]]) entry = nil;
        NSString *version = entry[@"version"];
        NSString *urlStr = entry[@"downloadURL"];
        NSString *sha = entry[@"sha256"];
        NSURL *url = [urlStr isKindOfClass:[NSString class]] ? [NSURL URLWithString:urlStr] : nil;
        if (![version isKindOfClass:[NSString class]] || ![sha isKindOfClass:[NSString class]] || sha.length != 64 || !url) {
            completion(nil, rs_update_error([NSString stringWithFormat:@"The latest release has no update info for %@.", assetName]));
            return;
        }
        RawShuffleUpdate *u = [[RawShuffleUpdate alloc] init];
        u.version = version;
        u.downloadURL = url;
        u.sha256 = sha.lowercaseString;
        completion(u, nil);
    });
}

// Replaces destPath only after the whole file has arrived and matches the published SHA-256.
// The atomic write swaps in a new file, so the copy already mapped into this process is untouched.
static void rs_update_install(RawShuffleUpdate *update, NSString *destPath, void (^completion)(NSError * _Nullable error)) {
    rs_update_get(update.downloadURL, ^(NSData * _Nullable data, NSError * _Nullable error) {
        if (!data) { completion(error); return; }
        if (![rs_update_sha256(data) isEqualToString:update.sha256]) {
            completion(rs_update_error(@"The download did not match its checksum. Nothing was changed."));
            return;
        }
        NSError *writeError = nil;
        BOOL ok = [data writeToFile:destPath options:NSDataWritingAtomic error:&writeError];
        completion(ok ? nil : (writeError ?: rs_update_error(@"Could not write the tweak file.")));
    });
}

NS_ASSUME_NONNULL_END
