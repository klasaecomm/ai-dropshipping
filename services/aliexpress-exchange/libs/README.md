# AliExpress Open Platform SDK

`build.gradle` compiles against `libs/aliexpress-gop-sdk.jar`. The jar is the Java SDK that AliExpress Open Platform
generates for an app (manifest `Created-By: gop-auto-sdk`, packages `com.global.iop.*` and `com.aliexpress.open.*`).
It is not published to Maven Central and ships without a license that allows redistribution, so it is not included here.

To build the service:

1. Sign in to the AliExpress Open Platform console (https://openservice.aliexpress.com) with the account that owns
   your app.
2. Open the app, download the Java SDK and unpack it.
3. Copy the SDK jar to `services/aliexpress-exchange/libs/aliexpress-gop-sdk.jar`.

The code uses only the generic client: `IopClient`, `IopClientImpl`, `IopRequest`, `IopResponse`, `BaseGopRequest`,
`Protocol`, `ApiException`, `FileItem` and `IopLogger`. Any SDK version that contains these classes works; the
generated request/response classes for individual API methods are not used.

`libs/*.jar` is listed in `.gitignore`, so the jar does not get committed by accident.
