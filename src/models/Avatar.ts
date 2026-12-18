import mongoose, {
    Schema,
    Document,
  } from "mongoose";
  
  export interface IAvatar extends Document {
    name: string;
    imageUrl: string;
    isActive: boolean;
  }
  
  const AvatarSchema = new Schema<IAvatar>(
    {
      name: {
        type: String,
        required: true,
        trim: true,
        maxlength: 80,
      },
  
      imageUrl: {
        type: String,
        required: true,
      },
  
      isActive: {
        type: Boolean,
        default: true,
      },
    },
    {
      timestamps: true,
    }
  );
  
  export default
    mongoose.models.Avatar ||
    mongoose.model<IAvatar>("Avatar", AvatarSchema);