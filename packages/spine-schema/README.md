# @spineworkspace/spine-schema

The canonical, declarative SpineWorkspace Spine v1 schema. It is safe for
frontends, partner applications, and schema tooling to consume.

```ts
import { getWorkbench, ROOT_CONCEPTS } from "@spineworkspace/spine-schema";

const salesWorkbench = getWorkbench("sales");
const account = ROOT_CONCEPTS.Organization;
```

This package describes schema, fields, and workbench definitions. It does not
provide access to tenant data or execute capabilities; use `@spineworkspace/sdk`
through the Gateway for governed platform operations.
