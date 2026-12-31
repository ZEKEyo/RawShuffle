// RawShuffleSpotify.m — Deep Native CSPRNG Shuffle & Smart-Shuffle Blocker for Spotify iOS v9.2.2
// Zero CydiaSubstrate dependency — links only Foundation, UIKit, CoreGraphics, QuartzCore, Security, MediaPlayer.
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <MediaPlayer/MediaPlayer.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import "../Shared/RawShuffleCore.h"
#import "../Shared/RawShuffleHUD.h"
#import "../Shared/RawShuffleSwizzle.h"

static const void *kRSLastShuffledSigKey = &kRSLastShuffledSigKey;
static const void *kRSLastRevisionKey = &kRSLastRevisionKey;

static BOOL gSpotifyShuffleActive = YES;

// Live Spotify playlist catalog for instant Search (`🔍`)
static NSObject *gSpotifyCatalogLock = nil;
static NSMutableArray<NSString *> *gSpotifyTrackURIs = nil;
static NSMutableDictionary<NSString *, NSDictionary<NSString *, NSString *> *> *gSpotifyTrackMeta = nil;
static NSMutableDictionary<NSString *, id> *gSpotifyTrackObjByURI = nil;
static NSString *gSpotifyCurrentURI = nil;
static NSString *gSpotifyCurrentTitle = nil;
static __weak id gSpotifyESPClient = nil;
static id gSpotifyLastPlayReq = nil;
static __weak id gSpotifyPlayerObj = nil;

static void rs_spotify_init_catalog(void) {
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        gSpotifyCatalogLock = [[NSObject alloc] init];
        gSpotifyTrackURIs = [NSMutableArray array];
        gSpotifyTrackMeta = [NSMutableDictionary dictionary];
        gSpotifyTrackObjByURI = [NSMutableDictionary dictionary];
    });
}

static id _Nullable rs_sp_safe_getter(id _Nullable obj, NSString *selName) {
    if (!obj || !selName.length) return nil;
    SEL sel = NSSelectorFromString(selName);
    if (![obj respondsToSelector:sel]) return nil;
    Method m = class_getInstanceMethod(object_getClass(obj), sel);
    if (!m || method_getNumberOfArguments(m) != 2) return nil;
    const char *enc = method_getTypeEncoding(m);
    if (!enc || enc[0] != '@') return nil;
    return ((id (*)(id, SEL))objc_msgSend)(obj, sel);
}

static BOOL rs_sp_safe_setter(id _Nullable obj, NSString *selName, id _Nullable val) {
    if (!obj || !selName.length) return NO;
    SEL sel = NSSelectorFromString(selName);
    if (![obj respondsToSelector:sel]) return NO;
    Method m = class_getInstanceMethod(object_getClass(obj), sel);
    if (!m || method_getNumberOfArguments(m) != 3) return NO;
    char argType[16] = {0};
    method_getArgumentType(m, 2, argType, sizeof(argType));
    if (argType[0] != '@') return NO;
    ((void (*)(id, SEL, id))objc_msgSend)(obj, sel, val);
    return YES;
}

static NSString *rs_sp_str(id _Nullable val) {
    if (!val) return @"";
    if ([val isKindOfClass:[NSString class]]) return [(NSString *)val stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if ([val isKindOfClass:[NSURL class]]) return [(NSURL *)val absoluteString] ?: @"";
    return [[val description] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] ?: @"";
}

static NSString *rs_sp_format_ms(NSInteger ms) {
    if (ms <= 0) return @"";
    NSInteger sec = ms / 1000;
    NSInteger m = sec / 60;
    NSInteger s = sec % 60;
    return [NSString stringWithFormat:@"%ld:%02ld", (long)m, (long)s];
}

static void rs_spotify_catalog_tracks(NSArray * _Nullable tracks, BOOL replaceIfLarger) {
    if (![tracks isKindOfClass:[NSArray class]] || tracks.count == 0) return;
    rs_spotify_init_catalog();

    NSMutableArray<NSString *> *newUris = [NSMutableArray arrayWithCapacity:tracks.count];
    NSMutableSet<NSString *> *seen = [NSMutableSet setWithCapacity:tracks.count];
    NSMutableDictionary<NSString *, NSDictionary<NSString *, NSString *> *> *metaUpdates = [NSMutableDictionary dictionary];
    NSMutableDictionary<NSString *, id> *objUpdates = [NSMutableDictionary dictionary];

    for (id tr in tracks) {
        if (!tr) continue;
        NSString *uri = rs_sp_str(rs_sp_safe_getter(tr, @"URI"));
        if (!uri.length) uri = rs_sp_str(rs_sp_safe_getter(tr, @"trackURI"));
        if (!uri.length) uri = rs_sp_str(rs_sp_safe_getter(tr, @"uri"));
        if (!uri.length) continue;

        NSDictionary *metaDict = nil;
        id rawMeta = rs_sp_safe_getter(tr, @"metadata");
        if ([rawMeta isKindOfClass:[NSDictionary class]]) metaDict = (NSDictionary *)rawMeta;

        NSString *title = rs_sp_str(rs_sp_safe_getter(tr, @"trackTitle"));
        if (!title.length) title = rs_sp_str(rs_sp_safe_getter(tr, @"name"));
        if (!title.length) title = rs_sp_str(rs_sp_safe_getter(tr, @"title"));
        if (!title.length && metaDict) title = rs_sp_str(metaDict[@"title"]);

        NSString *artist = rs_sp_str(rs_sp_safe_getter(tr, @"artistTitle"));
        if (!artist.length) artist = rs_sp_str(rs_sp_safe_getter(tr, @"artistName"));
        if (!artist.length) artist = rs_sp_str(rs_sp_safe_getter(tr, @"subtitle"));
        if (!artist.length && metaDict) artist = rs_sp_str(metaDict[@"artist_name"] ?: metaDict[@"artist"]);

        NSString *album = rs_sp_str(rs_sp_safe_getter(tr, @"albumTitle"));
        if (!album.length && metaDict) album = rs_sp_str(metaDict[@"album_title"]);

        NSString *durText = @"";
        if (metaDict && metaDict[@"duration"]) {
            durText = rs_sp_format_ms([rs_sp_str(metaDict[@"duration"]) integerValue]);
        }

        if (![seen containsObject:uri]) {
            [seen addObject:uri];
            [newUris addObject:uri];
        }
        objUpdates[uri] = tr;

        if (title.length || artist.length || album.length || durText.length) {
            NSString *sub = artist;
            if (album.length > 0 && ![album isEqualToString:title]) {
                sub = sub.length > 0 ? [NSString stringWithFormat:@"%@ · %@", sub, album] : album;
            }
            metaUpdates[uri] = @{
                @"title": title ?: @"",
                @"subtitle": sub ?: @"",
                @"duration": durText ?: @""
            };
        }
    }

    if (newUris.count == 0) return;

    @synchronized(gSpotifyCatalogLock) {
        for (NSString *u in metaUpdates) {
            NSDictionary *upd = metaUpdates[u];
            NSDictionary *old = gSpotifyTrackMeta[u];
            if (!old || ([upd[@"title"] length] > [old[@"title"] length])) {
                gSpotifyTrackMeta[u] = upd;
            }
        }
        for (NSString *u in objUpdates) {
            gSpotifyTrackObjByURI[u] = objUpdates[u];
        }
        if (replaceIfLarger && newUris.count >= gSpotifyTrackURIs.count) {
            [gSpotifyTrackURIs setArray:newUris];
        } else {
            NSMutableSet<NSString *> *existingSet = [NSMutableSet setWithArray:gSpotifyTrackURIs];
            for (NSString *u in newUris) {
                if (![existingSet containsObject:u]) {
                    [existingSet addObject:u];
                    [gSpotifyTrackURIs addObject:u];
                }
            }
        }
    }

    dispatch_async(dispatch_get_main_queue(), ^{
        [[RawShuffleHUD shared] refreshAppearance];
    });
}

static BOOL rs_spotify_play_selected_track(RawShuffleSearchTrack *track) {
    if (!track || !track.identifier.length) return NO;
    NSString *targetUri = track.identifier;
    id espClient = gSpotifyESPClient;
    id lastPlayReq = gSpotifyLastPlayReq;
    id playerObj = gSpotifyPlayerObj;
    id trackObj = nil;
    @synchronized(gSpotifyCatalogLock) {
        trackObj = gSpotifyTrackObjByURI[targetUri];
    }

    // Tier 1: Clone last Orbit ESPPlayRequest and set skipTo.trackUri so playback stays inside the playlist context!
    if (espClient && lastPlayReq && [lastPlayReq conformsToProtocol:@protocol(NSCopying)]) {
        SEL playSel = NSSelectorFromString(@"play:onResponse:");
        if ([espClient respondsToSelector:playSel]) {
            id reqCopy = [lastPlayReq copy];
            id opts = rs_sp_safe_getter(reqCopy, @"options") ?: rs_sp_safe_getter(reqCopy, @"playOptions");
            if (opts) {
                id skipTo = rs_sp_safe_getter(opts, @"skipTo");
                if (!skipTo) {
                    Class skipCls = NSClassFromString(@"ESPSkipToTrack") ?: NSClassFromString(@"SPTPlayerSkipToTrack");
                    if (skipCls) {
                        skipTo = [[skipCls alloc] init];
                        rs_sp_safe_setter(opts, @"setSkipTo:", skipTo);
                    }
                }
                if (skipTo) {
                    BOOL setOk = rs_sp_safe_setter(skipTo, @"setTrackUri:", targetUri)
                              || rs_sp_safe_setter(skipTo, @"setTrackURI:", [NSURL URLWithString:targetUri]);
                    if (setOk) {
                        rs_sp_safe_setter(skipTo, @"setTrackUid:", nil);
                        ((id (*)(id, SEL, id, id))objc_msgSend)(espClient, playSel, reqCopy, ^(id _Nullable r, NSError * _Nullable e) {
                            (void)r; (void)e;
                        });
                        [[RawShuffleSettings shared] recordHookHit:@"Search.Play.ESPClient"];
                        return YES;
                    }
                }
            }
        }
    }

    // Tier 2: Direct player skipToTrack: / playTrack: if captured
    if (playerObj && trackObj) {
        for (NSString *selName in @[@"skipToTrack:", @"playTrack:"]) {
            SEL s = NSSelectorFromString(selName);
            if ([playerObj respondsToSelector:s]) {
                Method m = class_getInstanceMethod(object_getClass(playerObj), s);
                if (m && method_getNumberOfArguments(m) == 3) {
                    ((void (*)(id, SEL, id))objc_msgSend)(playerObj, s, trackObj);
                    [[RawShuffleSettings shared] recordHookHit:@"Search.Play.PlayerObj"];
                    return YES;
                }
            }
        }
    }

    // Tier 3: Guaranteed native Spotify URI deep-link inside the app (spotify:track:...)
    NSURL *uriURL = [NSURL URLWithString:targetUri];
    if (uriURL) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [[UIApplication sharedApplication] openURL:uriURL options:@{} completionHandler:nil];
        });
        [[RawShuffleSettings shared] recordHookHit:@"Search.Play.OpenURI"];
        return YES;
    }
    return NO;
}

static Class rs_find_class_exact_or_suffix(NSString *exactName, NSString *suffix) {
    Class c = NSClassFromString(exactName);
    if (c) return c;
    unsigned int numClasses = 0;
    Class *classes = objc_copyClassList(&numClasses);
    if (!classes) return Nil;
    Class found = Nil;
    for (unsigned int i = 0; i < numClasses; i++) {
        const char *cname = class_getName(classes[i]);
        if (!cname) continue;
        NSString *s = [NSString stringWithUTF8String:cname];
        if ([s isEqualToString:exactName] || (suffix.length && [s hasSuffix:suffix])) {
            found = classes[i];
            break;
        }
    }
    free(classes);
    return found;
}

static NSString *rs_spotify_item_key(id item) {
    if (!item) return @"";
    if ([item respondsToSelector:@selector(URI)]) {
        id uri = ((id (*)(id, SEL))objc_msgSend)(item, @selector(URI));
        if (uri) return [uri description];
    }
    if ([item respondsToSelector:@selector(trackURI)]) {
        id uri = ((id (*)(id, SEL))objc_msgSend)(item, @selector(trackURI));
        if (uri) return [uri description];
    }
    return [item description] ?: @"";
}

static BOOL rs_spotify_track_is_manual_queue(id track) {
    if (!track) return NO;
    SEL selManual = NSSelectorFromString(@"spt_wasManuallyQueued");
    if ([track respondsToSelector:selManual]) {
        return ((BOOL (*)(id, SEL))objc_msgSend)(track, selManual);
    }
    SEL selQueued = NSSelectorFromString(@"spt_isQueued");
    if ([track respondsToSelector:selQueued]) {
        return ((BOOL (*)(id, SEL))objc_msgSend)(track, selQueued);
    }
    return NO;
}

// Preserves user's manually queued tracks at the front, CSPRNG-shuffles remaining playlist context tracks
static NSArray *rs_spotify_shuffle_preserving_manual(NSArray *tracks) {
    if (tracks.count <= 1) return tracks;
    NSMutableArray *manual = [NSMutableArray array];
    NSMutableArray *context = [NSMutableArray arrayWithCapacity:tracks.count];
    for (id tr in tracks) {
        if (rs_spotify_track_is_manual_queue(tr)) {
            [manual addObject:tr];
        } else {
            [context addObject:tr];
        }
    }
    if (context.count <= 1) return tracks;

    RawShuffleSettings *settings = [RawShuffleSettings shared];
    NSArray *shuffledCtx = nil;
    if (settings.reduceRepeats) {
        shuffledCtx = rs_weighted_shuffle_array(context, nil, settings.sessionPlayCounts, ^NSString *(id item) {
            return rs_spotify_item_key(item);
        });
    } else {
        shuffledCtx = rs_csprng_shuffle_array(context, nil);
    }
    settings.shuffleCount++;

    if (manual.count == 0) return shuffledCtx;
    NSMutableArray *combined = [NSMutableArray arrayWithCapacity:tracks.count];
    [combined addObjectsFromArray:manual];
    [combined addObjectsFromArray:shuffledCtx];
    return [combined copy];
}

// Order-independent fingerprint of a track list so repeated UI setter calls don't endlessly re-shuffle
static NSString *rs_spotify_set_signature(NSArray *tracks) {
    if (!tracks.count) return @"";
    NSMutableArray<NSString *> *keys = [NSMutableArray arrayWithCapacity:MIN(tracks.count, (NSUInteger)24)];
    NSUInteger step = MAX((NSUInteger)1, tracks.count / 24);
    for (NSUInteger i = 0; i < tracks.count; i += step) {
        [keys addObject:rs_spotify_item_key(tracks[i])];
    }
    [keys sortUsingSelector:@selector(compare:)];
    return [NSString stringWithFormat:@"%lu|%@", (unsigned long)tracks.count, [keys componentsJoinedByString:@","]];
}

static void rs_install_spotify_hooks(void) {
    RawShuffleSettings *settings = [RawShuffleSettings shared];

    // -------------------------------------------------------------------------
    // 1. Block Smart Shuffle when RawShuffle is enabled (stops recommended songs injection)
    //    SmartShuffle_CoreImpl.OBJCONLY_SmartShuffleAllowedSettingProviderAdapter
    // -------------------------------------------------------------------------
    Class smartAllowCls = rs_find_class_exact_or_suffix(
        @"SmartShuffle_CoreImpl.OBJCONLY_SmartShuffleAllowedSettingProviderAdapter",
        @"SmartShuffleAllowedSettingProviderAdapter"
    );
    if (smartAllowCls) {
        SEL allowSel = NSSelectorFromString(@"isSmartShuffleAllowed");
        Method m = class_getInstanceMethod(smartAllowCls, allowSel);
        if (m && method_getNumberOfArguments(m) == 2) {
            IMP origImp = method_getImplementation(m);
            typedef BOOL (*OrigFn)(id, SEL);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(m, imp_implementationWithBlock(^BOOL(id _self) {
                [settings recordHookHit:@"SmartShuffleAllowed.isSmartShuffleAllowed"];
                if (settings.enabled && settings.blockSmartShuffle) {
                    return NO;
                }
                return origFn(_self, allowSel);
            }));
            [settings logHook:@"Hooked -[OBJCONLY_SmartShuffleAllowedSettingProviderAdapter isSmartShuffleAllowed]"];
        }
    }

    // -------------------------------------------------------------------------
    // 2. Track Shuffle State toggles in SmartShuffleHandlerImplementation
    //    setShuffleState:for:showConfirmationUI:completion: [v44@0:8Q16@24B32@?36]
    // -------------------------------------------------------------------------
    Class smartHandlerCls = rs_find_class_exact_or_suffix(
        @"SmartShuffle_CoreImpl.SmartShuffleHandlerImplementation",
        @".SmartShuffleHandlerImplementation"
    );
    if (smartHandlerCls) {
        SEL setStateSel = NSSelectorFromString(@"setShuffleState:for:showConfirmationUI:completion:");
        Method m = class_getInstanceMethod(smartHandlerCls, setStateSel);
        if (m && method_getNumberOfArguments(m) == 6) {
            IMP origImp = method_getImplementation(m);
            typedef void (*OrigFn)(id, SEL, NSUInteger, id, BOOL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(m, imp_implementationWithBlock(^(id _self, NSUInteger state, id entity, BOOL showUI, id completion) {
                [settings recordHookHit:@"SmartShuffleHandler.setShuffleState"];
                // State 0 = Off, 1 = Regular Shuffle, 2 = Smart Shuffle
                NSUInteger effectiveState = state;
                if (settings.enabled && settings.blockSmartShuffle && state == 2) {
                    effectiveState = 1; // Downgrade Smart Shuffle -> standard Shuffle
                }
                gSpotifyShuffleActive = (effectiveState != 0);
                origFn(_self, setStateSel, effectiveState, entity, showUI, completion);
            }));
            [settings logHook:@"Hooked -[SmartShuffleHandlerImplementation setShuffleState:for:showConfirmationUI:completion:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 3. SPTPlayerContextPage -setTracks: [v24@0:8@16]
    //    Reorders playlist context pages with Hardware CSPRNG when RawShuffle is active
    // -------------------------------------------------------------------------
    Class ctxPageCls = NSClassFromString(@"SPTPlayerContextPage");
    if (ctxPageCls) {
        SEL setTrSel = NSSelectorFromString(@"setTracks:");
        Method m = class_getInstanceMethod(ctxPageCls, setTrSel);
        if (m && method_getNumberOfArguments(m) == 3) {
            IMP origImp = method_getImplementation(m);
            typedef void (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(m, imp_implementationWithBlock(^(id _self, id tracksObj) {
                [settings recordHookHit:@"SPTPlayerContextPage.setTracks"];
                if ([tracksObj isKindOfClass:[NSArray class]]) {
                    rs_spotify_catalog_tracks((NSArray *)tracksObj, YES);
                }
                if (settings.enabled && gSpotifyShuffleActive && [tracksObj isKindOfClass:[NSArray class]]) {
                    NSArray *tracks = (NSArray *)tracksObj;
                    if (tracks.count > 1) {
                        NSString *sig = rs_spotify_set_signature(tracks);
                        NSString *prevSig = objc_getAssociatedObject(_self, kRSLastShuffledSigKey);
                        if (![sig isEqualToString:prevSig]) {
                            objc_setAssociatedObject(_self, kRSLastShuffledSigKey, sig, OBJC_ASSOCIATION_COPY_NONATOMIC);
                            tracksObj = rs_spotify_shuffle_preserving_manual(tracks);
                        }
                    }
                }
                origFn(_self, setTrSel, tracksObj);
            }));
            [settings logHook:@"Hooked -[SPTPlayerContextPage setTracks:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 4. SPTPlayerQueueImplementation -setNextTracks: [v24@0:8@16]
    // -------------------------------------------------------------------------
    Class qImplCls = NSClassFromString(@"SPTPlayerQueueImplementation");
    if (qImplCls) {
        SEL setNextSel = NSSelectorFromString(@"setNextTracks:");
        Method m = class_getInstanceMethod(qImplCls, setNextSel);
        if (m && method_getNumberOfArguments(m) == 3) {
            IMP origImp = method_getImplementation(m);
            typedef void (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(m, imp_implementationWithBlock(^(id _self, id tracksObj) {
                [settings recordHookHit:@"SPTPlayerQueueImpl.setNextTracks"];
                if ([tracksObj isKindOfClass:[NSArray class]]) {
                    rs_spotify_catalog_tracks((NSArray *)tracksObj, NO);
                }
                if (settings.enabled && gSpotifyShuffleActive && [tracksObj isKindOfClass:[NSArray class]]) {
                    NSArray *tracks = (NSArray *)tracksObj;
                    if (tracks.count > 1) {
                        NSString *sig = rs_spotify_set_signature(tracks);
                        NSString *prevSig = objc_getAssociatedObject(_self, kRSLastShuffledSigKey);
                        if (![sig isEqualToString:prevSig]) {
                            objc_setAssociatedObject(_self, kRSLastShuffledSigKey, sig, OBJC_ASSOCIATION_COPY_NONATOMIC);
                            tracksObj = rs_spotify_shuffle_preserving_manual(tracks);
                        }
                    }
                }
                origFn(_self, setNextSel, tracksObj);
            }));
            [settings logHook:@"Hooked -[SPTPlayerQueueImplementation setNextTracks:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 5. SPTPlayerQueueSnapshotImpl -initWithTracks:revision: [@32@0:8@16@24]
    // -------------------------------------------------------------------------
    Class snapCls = NSClassFromString(@"SPTPlayerQueueSnapshotImpl");
    if (snapCls) {
        SEL initSnapSel = NSSelectorFromString(@"initWithTracks:revision:");
        Method m = class_getInstanceMethod(snapCls, initSnapSel);
        if (m && method_getNumberOfArguments(m) == 4) {
            IMP origImp = method_getImplementation(m);
            typedef id (*OrigFn)(id, SEL, id, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(m, imp_implementationWithBlock(^id(id _self, id tracksObj, id revision) {
                [settings recordHookHit:@"SPTPlayerQueueSnapshot.initWithTracks"];
                if ([tracksObj isKindOfClass:[NSArray class]]) {
                    rs_spotify_catalog_tracks((NSArray *)tracksObj, NO);
                }
                if (settings.enabled && gSpotifyShuffleActive && [tracksObj isKindOfClass:[NSArray class]]) {
                    NSArray *tracks = (NSArray *)tracksObj;
                    if (tracks.count > 1) {
                        tracksObj = rs_spotify_shuffle_preserving_manual(tracks);
                    }
                }
                return origFn(_self, initSnapSel, tracksObj, revision);
            }));
            [settings logHook:@"Hooked -[SPTPlayerQueueSnapshotImpl initWithTracks:revision:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 6. ESPContextPlayerClientImpl — observe C++ Orbit setQueue / getQueue traffic
    // -------------------------------------------------------------------------
    Class espClientCls = NSClassFromString(@"ESPContextPlayerClientImpl");
    if (espClientCls) {
        SEL setQSel = NSSelectorFromString(@"setQueue:onResponse:");
        Method mSetQ = class_getInstanceMethod(espClientCls, setQSel);
        if (mSetQ && method_getNumberOfArguments(mSetQ) == 4) {
            IMP origImp = method_getImplementation(mSetQ);
            typedef id (*OrigFn)(id, SEL, id, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mSetQ, imp_implementationWithBlock(^id(id _self, id req, id respBlock) {
                gSpotifyESPClient = _self;
                [settings recordHookHit:@"ESPContextPlayerClient.setQueue"];
                if (req) {
                    SEL getNextArr = NSSelectorFromString(@"nextTracksArray");
                    if ([req respondsToSelector:getNextArr]) {
                        id arr = ((id (*)(id, SEL))objc_msgSend)(req, getNextArr);
                        if ([arr isKindOfClass:[NSArray class]]) {
                            rs_spotify_catalog_tracks((NSArray *)arr, NO);
                        }
                    }
                }
                if (settings.enabled && gSpotifyShuffleActive && req) {
                    // Inspect & shuffle nextTracksArray / nextTracks on the protobuf request if mutable/settable
                    SEL getNextArr = NSSelectorFromString(@"nextTracksArray");
                    SEL setNextArr = NSSelectorFromString(@"setNextTracksArray:");
                    if ([req respondsToSelector:getNextArr] && [req respondsToSelector:setNextArr]) {
                        id arr = ((id (*)(id, SEL))objc_msgSend)(req, getNextArr);
                        if ([arr isKindOfClass:[NSArray class]] && [(NSArray *)arr count] > 1) {
                            NSArray *shuffled = rs_spotify_shuffle_preserving_manual((NSArray *)arr);
                            ((void (*)(id, SEL, id))objc_msgSend)(req, setNextArr, [shuffled mutableCopy]);
                            [settings recordHookHit:@"ESPContextPlayerClient.setQueue.shuffled"];
                        }
                    }
                }
                return origFn(_self, setQSel, req, respBlock);
            }));
            [settings logHook:@"Hooked -[ESPContextPlayerClientImpl setQueue:onResponse:]"];
        }

        // Also hook Orbit play:onResponse:, preparePlay:onResponse:, and skipNext:onResponse:
        for (NSString *selStr in @[@"play:onResponse:", @"preparePlay:onResponse:", @"skipNext:onResponse:"]) {
            SEL pSel = NSSelectorFromString(selStr);
            Method mP = class_getInstanceMethod(espClientCls, pSel);
            if (mP && method_getNumberOfArguments(mP) == 4) {
                IMP origImp = method_getImplementation(mP);
                typedef id (*OrigFn)(id, SEL, id, id);
                OrigFn origFn = (OrigFn)origImp;
                NSString *hitName = [NSString stringWithFormat:@"ESPContextPlayerClient.%@", selStr];
                method_setImplementation(mP, imp_implementationWithBlock(^id(id _self, id req, id respBlock) {
                    gSpotifyESPClient = _self;
                    [settings recordHookHit:hitName];
                    if (req && ([selStr hasPrefix:@"play:"] || [selStr hasPrefix:@"preparePlay:"])) {
                        if ([selStr hasPrefix:@"play:"] && [req conformsToProtocol:@protocol(NSCopying)]) {
                            gSpotifyLastPlayReq = [req copy];
                        }
                        SEL ctxSel = NSSelectorFromString(@"context");
                        if ([req respondsToSelector:ctxSel]) {
                            id ctx = ((id (*)(id, SEL))objc_msgSend)(req, ctxSel);
                            SEL pagesSel = NSSelectorFromString(@"pagesArray");
                            if (ctx && [ctx respondsToSelector:pagesSel]) {
                                id pages = ((id (*)(id, SEL))objc_msgSend)(ctx, pagesSel);
                                if ([pages isKindOfClass:[NSArray class]]) {
                                    NSMutableArray *allPageTracks = [NSMutableArray array];
                                    for (id page in (NSArray *)pages) {
                                        SEL trSel = NSSelectorFromString(@"tracksArray");
                                        if ([page respondsToSelector:trSel]) {
                                            id trs = ((id (*)(id, SEL))objc_msgSend)(page, trSel);
                                            if ([trs isKindOfClass:[NSArray class]]) {
                                                [allPageTracks addObjectsFromArray:(NSArray *)trs];
                                            }
                                        }
                                    }
                                    if (allPageTracks.count > 0) {
                                        rs_spotify_catalog_tracks(allPageTracks, YES);
                                    }
                                }
                            }
                        }
                    }
                    if (settings.enabled && gSpotifyShuffleActive && req &&
                        ([selStr hasPrefix:@"play:"] || [selStr hasPrefix:@"preparePlay:"])) {
                        SEL ctxSel = NSSelectorFromString(@"context");
                        if ([req respondsToSelector:ctxSel]) {
                            id ctx = ((id (*)(id, SEL))objc_msgSend)(req, ctxSel);
                            SEL pagesSel = NSSelectorFromString(@"pagesArray");
                            if (ctx && [ctx respondsToSelector:pagesSel]) {
                                id pages = ((id (*)(id, SEL))objc_msgSend)(ctx, pagesSel);
                                if ([pages isKindOfClass:[NSArray class]]) {
                                    for (id page in (NSArray *)pages) {
                                        SEL trSel = NSSelectorFromString(@"tracksArray");
                                        SEL setTrSel = NSSelectorFromString(@"setTracksArray:");
                                        if ([page respondsToSelector:trSel] && [page respondsToSelector:setTrSel]) {
                                            id trs = ((id (*)(id, SEL))objc_msgSend)(page, trSel);
                                            if ([trs isKindOfClass:[NSArray class]] && [(NSArray *)trs count] > 1) {
                                                NSArray *shuf = rs_spotify_shuffle_preserving_manual((NSArray *)trs);
                                                ((void (*)(id, SEL, id))objc_msgSend)(page, setTrSel, [shuf mutableCopy]);
                                                [settings recordHookHit:@"ESPContextPlayerClient.play.shuffledPages"];
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    return origFn(_self, pSel, req, respBlock);
                }));
                [settings logHook:[NSString stringWithFormat:@"Hooked -[ESPContextPlayerClientImpl %@]", selStr]];
            }
        }
    }

    // -------------------------------------------------------------------------
    // 7. Track Now Playing transitions via MPNowPlayingInfoCenter to feed Reduce Session Repeats
    // -------------------------------------------------------------------------
    Class npClass = [MPNowPlayingInfoCenter class];
    SEL setInfoSel = @selector(setNowPlayingInfo:);
    Method m = class_getInstanceMethod(npClass, setInfoSel);
    if (m) {
        IMP origImp = method_getImplementation(m);
        typedef void (*OrigSetInfo)(id, SEL, NSDictionary *);
        OrigSetInfo origFn = (OrigSetInfo)origImp;
        __block NSString *lastTrackKey = @"";
        IMP newImp = imp_implementationWithBlock(^(id _self, NSDictionary *info) {
            if ([info isKindOfClass:[NSDictionary class]]) {
                NSString *title = info[MPMediaItemPropertyTitle] ?: @"";
                NSString *artist = info[MPMediaItemPropertyArtist] ?: @"";
                NSString *key = [NSString stringWithFormat:@"%@ — %@", title, artist];
                if (title.length > 0 && ![key isEqualToString:lastTrackKey]) {
                    lastTrackKey = key;
                    gSpotifyCurrentTitle = [title copy];
                    [settings recordPlayForKey:key];
                    @synchronized(gSpotifyCatalogLock) {
                        for (NSString *u in gSpotifyTrackURIs) {
                            NSDictionary *m = gSpotifyTrackMeta[u];
                            if ([m[@"title"] isEqualToString:title]) {
                                gSpotifyCurrentURI = [u copy];
                                break;
                            }
                        }
                    }
                }
            }
            origFn(_self, setInfoSel, info);
        });
        method_setImplementation(m, newImp);
        [settings logHook:@"Hooked -[MPNowPlayingInfoCenter setNowPlayingInfo:]"];
    }
}

static NSString *rs_build_spotify_diagnostics(void) {
    RawShuffleSettings *s = [RawShuffleSettings shared];
    NSString *ver = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"] ?: @"?";
    NSString *bid = NSBundle.mainBundle.bundleIdentifier ?: @"?";

    // Also inspect ESPContextPlayer / SPTPlayerImpl play methods in case Orbit uses a separate playContext entry point
    NSArray<NSString *> *extraPlay = rs_scan_classes_for_diagnostics(
        @[@"ESPContextPlayerClient", @"ESPSetQueue", @"SPTPlayerImpl", @"SPTStatefulPlayerImpl", @"PlayContext"],
        @[@"play", @"queue", @"shuffle", @"tracks", @"skip"],
        25
    );

    NSMutableString *out = [NSMutableString string];
    [out appendFormat:@"=== RawShuffleSpotify v%s (Playlist Search + Orbit CSPRNG) Diagnostics ===\n", RS_VERSION];
    [out appendFormat:@"App: %@ (v%@)\n", bid, ver];
    [out appendFormat:@"Enabled: %@ | ReduceRepeats: %@ | BlockSmartShuffle: %@ | Shuffles: %lu\n\n",
     s.enabled ? @"YES" : @"NO",
     s.reduceRepeats ? @"YES" : @"NO",
     s.blockSmartShuffle ? @"YES" : @"NO",
     (unsigned long)s.shuffleCount];
    [out appendString:@"--- Active Hooks ---\n"];
    for (NSString *h in s.hookLog) {
        [out appendFormat:@"• %@\n", h];
    }
    [out appendString:@"\n--- Live Hook Hit Counts ---\n"];
    @synchronized(s.hookHitCounts) {
        for (NSString *k in [s.hookHitCounts.allKeys sortedArrayUsingSelector:@selector(compare:)]) {
            [out appendFormat:@"• %@: %@\n", k, s.hookHitCounts[k]];
        }
    }
    [out appendString:@"\n--- ESP/Player Play Methods ---\n"];
    for (NSString *d in extraPlay) {
        [out appendFormat:@"• %@\n", d];
    }
    return out;
}

__attribute__((constructor))
static void RawShuffleSpotifyInit(void) {
    @autoreleasepool {
        rs_spotify_init_catalog();
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            rs_install_spotify_hooks();
            RawShuffleHUD *hud = [RawShuffleHUD shared];
            hud.statusLineBuilder = ^NSString *{
                NSUInteger count = 0;
                @synchronized(gSpotifyCatalogLock) {
                    count = gSpotifyTrackURIs.count;
                }
                if (count > 0) {
                    return [NSString stringWithFormat:@"%lu tracks", (unsigned long)count];
                }
                return @"";
            };
            hud.tracksProvider = ^NSArray<RawShuffleSearchTrack *> *{
                NSMutableArray<RawShuffleSearchTrack *> *list = [NSMutableArray array];
                @synchronized(gSpotifyCatalogLock) {
                    for (NSUInteger i = 0; i < gSpotifyTrackURIs.count; i++) {
                        NSString *uri = gSpotifyTrackURIs[i];
                        NSDictionary<NSString *, NSString *> *meta = gSpotifyTrackMeta[uri];
                        RawShuffleSearchTrack *tr = [[RawShuffleSearchTrack alloc] init];
                        tr.index = (NSInteger)i;
                        tr.identifier = uri;
                        tr.title = meta[@"title"].length > 0 ? meta[@"title"] : uri;
                        tr.subtitle = meta[@"subtitle"] ?: @"";
                        tr.durationText = meta[@"duration"] ?: @"";
                        [list addObject:tr];
                    }
                }
                return [list copy];
            };
            hud.currentTrackIdProvider = ^NSString * _Nullable {
                @synchronized(gSpotifyCatalogLock) {
                    return gSpotifyCurrentURI;
                }
            };
            hud.onSelectTrack = ^BOOL(RawShuffleSearchTrack *track) {
                return rs_spotify_play_selected_track(track);
            };
            [hud installWithAppTag:@"Spotify" diagnosticsBuilder:^NSString *{
                return rs_build_spotify_diagnostics();
            }];
        });
    }
}
