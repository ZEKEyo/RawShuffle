// macOS test for RawShuffleUpdater.h. Run by CI with a scratch directory:  updater_test <dir>
#import "../Shared/RawShuffleUpdater.h"

static int failures = 0;
static void check(BOOL ok, NSString *name) {
    printf("%s  %s\n", ok ? "PASS" : "FAIL", name.UTF8String);
    if (!ok) failures++;
}

static RawShuffleUpdate *fetch(NSURL *manifest, NSString *asset, NSError **outErr) {
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    __block RawShuffleUpdate *result = nil;
    __block NSError *err = nil;
    rs_update_fetch_latest(manifest, asset, ^(RawShuffleUpdate *u, NSError *e) { result = u; err = e; dispatch_semaphore_signal(sem); });
    dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC));
    if (outErr) *outErr = err;
    return result;
}

static NSError *install(RawShuffleUpdate *u, NSString *dest) {
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    __block NSError *err = rs_update_error(@"timed out");
    rs_update_install(u, dest, ^(NSError *e) { err = e; dispatch_semaphore_signal(sem); });
    dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC));
    return err;
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        if (argc < 2) return 2;
        NSString *dir = @(argv[1]);
        NSString *payload = [dir stringByAppendingPathComponent:@"new.dylib"];
        NSString *dest = [dir stringByAppendingPathComponent:@"installed.dylib"];
        NSString *manifest = [dir stringByAppendingPathComponent:@"manifest.json"];
        NSData *newData = [@"new tweak bytes" dataUsingEncoding:NSUTF8StringEncoding];
        NSData *oldData = [@"old tweak bytes" dataUsingEncoding:NSUTF8StringEncoding];
        [newData writeToFile:payload atomically:YES];
        [oldData writeToFile:dest atomically:YES];

        NSDictionary *json = @{ @"tweaks": @{
            @"Good.dylib": @{ @"version": @"1.7.10", @"downloadURL": [NSURL fileURLWithPath:payload].absoluteString, @"sha256": rs_update_sha256(newData) },
            @"Broken.dylib": @{ @"version": @7 }
        } };
        [[NSJSONSerialization dataWithJSONObject:json options:0 error:nil] writeToFile:manifest atomically:YES];
        NSURL *manifestURL = [NSURL fileURLWithPath:manifest];

        check([rs_update_sha256([@"abc" dataUsingEncoding:NSUTF8StringEncoding]) isEqualToString:@"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"], @"sha256 known value");
        check(rs_update_is_newer(@"1.7.10", @"1.7.9"), @"1.7.10 is newer than 1.7.9");
        check(!rs_update_is_newer(@"1.7.8", @"1.7.8"), @"same version is not newer");
        check(!rs_update_is_newer(@"1.7.8", @"1.8.0"), @"older release is not newer");

        NSError *err = nil;
        check(!fetch(manifestURL, @"Missing.dylib", &err) && err, @"missing entry reports an error");
        check(!fetch(manifestURL, @"Broken.dylib", &err) && err, @"malformed entry reports an error");
        RawShuffleUpdate *u = fetch(manifestURL, @"Good.dylib", &err);
        check(u && !err && [u.version isEqualToString:@"1.7.10"], @"valid entry parses");

        NSString *goodSha = u.sha256;
        u.sha256 = [@"" stringByPaddingToLength:64 withString:@"0" startingAtIndex:0];
        check(install(u, dest) != nil, @"bad checksum is rejected");
        check([[NSData dataWithContentsOfFile:dest] isEqualToData:oldData], @"bad checksum leaves the old file in place");

        u.sha256 = goodSha;
        check(install(u, dest) == nil, @"good download installs");
        check([[NSData dataWithContentsOfFile:dest] isEqualToData:newData], @"installed file has the new contents");
        check(install(u, [dir stringByAppendingPathComponent:@"no-such-dir/x.dylib"]) != nil, @"unwritable path reports an error");
    }
    return failures ? 1 : 0;
}
